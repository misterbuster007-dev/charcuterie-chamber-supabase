create table public.chamber_sensor_assignments (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  zone text not null check (zone in ('fridge', 'curing', 'fermentation')),
  source_id uuid not null references public.home_assistant_sources(id) on delete cascade,
  temperature_id text not null,
  humidity_id text not null,
  assigned_at timestamptz not null,
  ended_at timestamptz check (ended_at >= assigned_at)
);

alter table public.chamber_sensor_assignments enable row level security;
revoke all on public.chamber_sensor_assignments from public, anon, authenticated;

create unique index chamber_sensor_assignments_active
  on public.chamber_sensor_assignments (owner_id, zone) where ended_at is null;
create index chamber_sensor_assignments_lookup
  on public.chamber_sensor_assignments (owner_id, zone, assigned_at);
create index chamber_sensor_assignments_cleanup
  on public.chamber_sensor_assignments (ended_at) where ended_at is not null;
create index chamber_sensor_history_global_cleanup
  on public.chamber_sensor_history (bucket);

create function public.track_chamber_sensor_assignment()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare boundary timestamptz;
begin
  if tg_op = 'UPDATE' then
    if (old.owner_id, old.zone, old.source_id, old.temperature_id, old.humidity_id)
        is not distinct from
       (new.owner_id, new.zone, new.source_id, new.temperature_id, new.humidity_id) then
      return null;
    end if;
  end if;

  boundary := clock_timestamp();
  if tg_op <> 'INSERT' then
    update public.chamber_sensor_assignments
    set ended_at = greatest(assigned_at, boundary)
    where owner_id = old.owner_id and zone = old.zone and ended_at is null
    returning ended_at into boundary;
    boundary := coalesce(boundary, clock_timestamp());
  end if;

  if tg_op <> 'DELETE' then
    insert into public.chamber_sensor_assignments (
      owner_id, zone, source_id, temperature_id, humidity_id, assigned_at
    ) values (
      new.owner_id, new.zone, new.source_id, new.temperature_id, new.humidity_id, boundary
    );
  end if;
  return null;
end;
$$;
revoke all on function public.track_chamber_sensor_assignment() from public, anon, authenticated;

create trigger track_chamber_sensor_assignment
after insert or update or delete on public.chamber_sensor_choices
for each row execute function public.track_chamber_sensor_assignment();

-- Only the current assignment is known. Begin its history at the migration timestamp.
insert into public.chamber_sensor_assignments (
  owner_id, zone, source_id, temperature_id, humidity_id, assigned_at
)
select owner_id, zone, source_id, temperature_id, humidity_id, statement_timestamp()
from public.chamber_sensor_choices
on conflict (owner_id, zone) where ended_at is null do nothing;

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
      and h.measured_at >= greatest(w.start_at, a.assigned_at)
      and h.measured_at <= w.end_at
      and (a.ended_at is null or h.measured_at < a.ended_at)
    where a.owner_id = auth.uid() and a.zone = chamber_zone
      and (a.ended_at is null or a.ended_at > w.start_at)
      and a.assigned_at <= w.end_at
  )
  select coalesce(jsonb_agg(jsonb_build_array(plotted_at, value, measured_at)
    order by plotted_at, measured_at), '[]'::jsonb)
  from readings;
$$;

revoke all on function public.read_chamber_sensor_history(text, text, timestamptz) from public;
grant execute on function public.read_chamber_sensor_history(text, text, timestamptz) to authenticated;

-- Expire history even when an old source is disconnected and never publishes again.
create extension if not exists pg_cron;
select cron.schedule('chamber-sensor-history-retention', '27 3 * * *', $job$
  delete from public.chamber_sensor_history where bucket < now() - interval '30 days';
  delete from public.chamber_sensor_assignments where ended_at < now() - interval '30 days';
$job$);
