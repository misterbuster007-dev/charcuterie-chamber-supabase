create table if not exists public.chamber_sensor_history (
  source_id uuid not null references public.home_assistant_sources(id) on delete cascade,
  entity_id text not null,
  bucket timestamptz not null,
  measured_at timestamptz not null,
  value double precision not null,
  primary key (source_id, entity_id, bucket)
);

create index if not exists chamber_sensor_history_retention
  on public.chamber_sensor_history (source_id, bucket);

alter table public.chamber_sensor_history enable row level security;
revoke all on public.chamber_sensor_history from public, anon, authenticated;

create or replace function public.publish_home_assistant_sensors(token uuid, sample jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare bridge uuid;
begin
  if jsonb_typeof(sample) is distinct from 'array' or length(sample::text) >= 32768 then return false; end if;
  update public.home_assistant_sources
  set sensors = sample, published_at = now()
  where write_hash = sha256(convert_to(token::text, 'UTF8'))
  returning id into bridge;
  if bridge is null then return false; end if;

  insert into public.chamber_sensor_history (source_id, entity_id, bucket, measured_at, value)
  select distinct on (reading->>'id', date_bin(interval '5 minutes', seen_at, '2000-01-01 00:00:00+00'::timestamptz))
    bridge, reading->>'id', date_bin(interval '5 minutes', seen_at, '2000-01-01 00:00:00+00'::timestamptz),
    seen_at, (reading->>'value')::double precision
  from jsonb_array_elements(sample) reading
  cross join lateral (
    select case when pg_input_is_valid(reading->>'measuredAt', 'timestamptz')
      then (reading->>'measuredAt')::timestamptz end as seen_at
  ) times
  where reading->>'kind' in ('temperature', 'humidity')
    and (reading->>'id') like 'sensor.%'
    and jsonb_typeof(reading->'value') = 'number'
    and seen_at between now() - interval '30 days' and now() + interval '1 minute'
  order by reading->>'id', date_bin(interval '5 minutes', seen_at, '2000-01-01 00:00:00+00'::timestamptz), seen_at desc
  on conflict (source_id, entity_id, bucket) do update
  set measured_at = excluded.measured_at, value = excluded.value
  where public.chamber_sensor_history.measured_at < excluded.measured_at;

  delete from public.chamber_sensor_history where source_id = bridge and bucket < now() - interval '30 days';
  return true;
end;
$$;

create or replace function public.read_chamber_sensor_history(chamber_zone text, sensor_kind text, from_time timestamptz)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_array(h.bucket, h.value, h.measured_at) order by h.bucket), '[]'::jsonb)
  from public.chamber_sensor_choices c
  join public.chamber_sensor_history h on h.source_id = c.source_id
    and h.entity_id = case sensor_kind
      when 'temperature' then c.temperature_id when 'humidity' then c.humidity_id end
  where c.owner_id = auth.uid() and c.zone = chamber_zone
    and h.bucket >= greatest(from_time, now() - interval '30 days')
    and h.bucket <= now();
$$;

revoke all on function public.read_chamber_sensor_history(text, text, timestamptz) from public;
grant execute on function public.read_chamber_sensor_history(text, text, timestamptz) to authenticated;

notify pgrst, 'reload schema';
