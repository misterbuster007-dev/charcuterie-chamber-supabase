-- Use one-minute history buckets for Home Assistant and eWeLink.
-- Sample the current Home Assistant state without rewriting its reported timestamp.
alter table public.chamber_sensor_history add column sampled_at timestamptz;

create or replace function public.publish_home_assistant_sensors(token uuid, sample jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare bridge uuid; source_provider text;
begin
  if jsonb_typeof(sample) is distinct from 'array' or length(sample::text) >= 32768 then return false; end if;
  update public.home_assistant_sources
  set sensors = sample, published_at = now()
  where write_hash = sha256(convert_to(token::text, 'UTF8'))
  returning id, provider into bridge, source_provider;
  if bridge is null then return false; end if;

  insert into public.chamber_sensor_history (source_id, entity_id, bucket, measured_at, sampled_at, value)
  select distinct on (reading->>'id', minute_bucket)
    bridge, reading->>'id', minute_bucket,
    seen_at, sampled_at, (reading->>'value')::double precision
  from jsonb_array_elements(sample) reading
  cross join lateral (
    select case when pg_input_is_valid(reading->>'measuredAt', 'timestamptz')
      then (reading->>'measuredAt')::timestamptz end as seen_at
  ) times
  cross join lateral (
    select case when source_provider = 'home-assistant' then statement_timestamp() end as sampled_at
  ) sample_times
  cross join lateral (
    select date_bin(interval '1 minute', coalesce(sampled_at, seen_at),
      '2000-01-01 00:00:00+00'::timestamptz) as minute_bucket
  ) buckets
  where reading->>'kind' in ('temperature', 'humidity')
    and (reading->>'id') like 'sensor.%'
    and jsonb_typeof(reading->'value') = 'number'
    and seen_at between now() - interval '30 days' and now() + interval '1 minute'
  order by reading->>'id', minute_bucket, seen_at desc
  on conflict (source_id, entity_id, bucket) do update
  set measured_at = excluded.measured_at, sampled_at = excluded.sampled_at, value = excluded.value
  where public.chamber_sensor_history.measured_at <= excluded.measured_at
    and (public.chamber_sensor_history.measured_at < excluded.measured_at or
      coalesce(public.chamber_sensor_history.sampled_at, '-infinity'::timestamptz) < excluded.sampled_at);

  delete from public.chamber_sensor_history where source_id = bridge and bucket < now() - interval '30 days';
  return true;
end;
$$;

create or replace function public.read_chamber_sensor_history(chamber_zone text, sensor_kind text, from_time timestamptz)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with time_window as (
    select greatest(from_time, now() - interval '30 days') as start_at, now() as end_at
  ), readings as (
    select greatest(h.bucket, a.assigned_at, w.start_at) as plotted_at,
      h.value, h.measured_at
    from public.chamber_sensor_assignments a
    join public.home_assistant_sources s on s.id = a.source_id and s.owner_id = a.owner_id
    cross join time_window w
    join public.chamber_sensor_history h on h.source_id = a.source_id
      and h.entity_id = case sensor_kind
        when 'temperature' then a.temperature_id when 'humidity' then a.humidity_id end
      and h.bucket >= greatest(w.start_at, a.assigned_at) - interval '5 minutes'
      and h.bucket <= least(w.end_at, a.ended_at)
      and coalesce(h.sampled_at, h.measured_at) >= greatest(w.start_at, a.assigned_at)
      and coalesce(h.sampled_at, h.measured_at) <= w.end_at
      and (a.ended_at is null or coalesce(h.sampled_at, h.measured_at) < a.ended_at)
    where a.owner_id = auth.uid() and a.zone = chamber_zone
      and (a.ended_at is null or a.ended_at > w.start_at)
      and a.assigned_at <= w.end_at
  )
  select coalesce(jsonb_agg(jsonb_build_array(plotted_at, value, measured_at)
    order by plotted_at, measured_at), '[]'::jsonb)
  from readings;
$$;
