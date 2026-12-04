create table if not exists public.home_assistant_sources (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  pairing_hash bytea unique,
  pairing_expires_at timestamptz not null default now() + interval '10 minutes',
  write_hash bytea unique,
  sensors jsonb not null default '[]'::jsonb,
  published_at timestamptz
);

create table if not exists public.chamber_sensor_choices (
  owner_id uuid not null references auth.users(id) on delete cascade,
  zone text not null check (zone in ('fridge', 'curing', 'fermentation')),
  source_id uuid not null references public.home_assistant_sources(id) on delete cascade,
  temperature_id text not null,
  humidity_id text not null,
  primary key (owner_id, zone)
);

alter table public.home_assistant_sources enable row level security;
alter table public.chamber_sensor_choices enable row level security;
revoke all on public.home_assistant_sources, public.chamber_sensor_choices from public, anon, authenticated;

create or replace function public.create_home_assistant_pairing()
returns uuid language plpgsql security definer set search_path = ''
as $$
declare code uuid := gen_random_uuid();
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  delete from public.home_assistant_sources where owner_id = auth.uid() and write_hash is null;
  if (select count(*) from public.home_assistant_sources where owner_id = auth.uid()) >= 8 then
    raise exception 'Connection limit reached';
  end if;
  insert into public.home_assistant_sources (owner_id, pairing_hash)
  values (auth.uid(), sha256(convert_to(code::text, 'UTF8')));
  return code;
end;
$$;

create or replace function public.register_home_assistant_bridge(code uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare writer uuid := gen_random_uuid();
begin
  update public.home_assistant_sources
  set write_hash = sha256(convert_to(writer::text, 'UTF8')), pairing_hash = null
  where pairing_hash = sha256(convert_to(code::text, 'UTF8')) and pairing_expires_at > now();
  if found then return writer; end if;
  return null;
end;
$$;

create or replace function public.publish_home_assistant_sensors(token uuid, sample jsonb)
returns boolean language sql security definer set search_path = ''
as $$
  with updated as (
    update public.home_assistant_sources
    set sensors = sample, published_at = now()
    where write_hash = sha256(convert_to(token::text, 'UTF8'))
      and jsonb_typeof(sample) = 'array' and length(sample::text) < 32768
    returning 1
  )
  select exists (select 1 from updated);
$$;

create or replace function public.list_home_assistant_sources()
returns table (id uuid, sensors jsonb, published_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select id, sensors, published_at from public.home_assistant_sources
  where owner_id = auth.uid() and write_hash is not null
  order by id;
$$;

create or replace function public.list_chamber_sensor_choices()
returns table (zone text, source_id uuid, temperature_id text, humidity_id text)
language sql stable security definer set search_path = ''
as $$
  select zone, source_id, temperature_id, humidity_id
  from public.chamber_sensor_choices where owner_id = auth.uid();
$$;

create or replace function public.save_chamber_sensor_choice(
  chamber_zone text, bridge_id uuid, temp_entity text, humidity_entity text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or chamber_zone not in ('fridge', 'curing', 'fermentation') then return false; end if;
  if not exists (
    select 1 from public.home_assistant_sources s
    where s.id = bridge_id and s.owner_id = auth.uid()
      and s.sensors @> jsonb_build_array(jsonb_build_object('id', temp_entity, 'kind', 'temperature'))
      and s.sensors @> jsonb_build_array(jsonb_build_object('id', humidity_entity, 'kind', 'humidity'))
  ) then return false; end if;
  insert into public.chamber_sensor_choices (owner_id, zone, source_id, temperature_id, humidity_id)
  values (auth.uid(), chamber_zone, bridge_id, temp_entity, humidity_entity)
  on conflict (owner_id, zone) do update
  set source_id = excluded.source_id, temperature_id = excluded.temperature_id, humidity_id = excluded.humidity_id;
  return true;
end;
$$;

create or replace function public.clear_chamber_sensor_choice(chamber_zone text)
returns void language sql security definer set search_path = ''
as $$
  delete from public.chamber_sensor_choices where owner_id = auth.uid() and zone = chamber_zone;
$$;

revoke all on function public.create_home_assistant_pairing() from public;
revoke all on function public.register_home_assistant_bridge(uuid) from public;
revoke all on function public.publish_home_assistant_sensors(uuid, jsonb) from public;
revoke all on function public.list_home_assistant_sources() from public;
revoke all on function public.list_chamber_sensor_choices() from public;
revoke all on function public.save_chamber_sensor_choice(text, uuid, text, text) from public;
revoke all on function public.clear_chamber_sensor_choice(text) from public;
grant execute on function public.create_home_assistant_pairing() to authenticated;
grant execute on function public.register_home_assistant_bridge(uuid) to anon, authenticated;
grant execute on function public.publish_home_assistant_sensors(uuid, jsonb) to anon, authenticated;
grant execute on function public.list_home_assistant_sources() to authenticated;
grant execute on function public.list_chamber_sensor_choices() to authenticated;
grant execute on function public.save_chamber_sensor_choice(text, uuid, text, text) to authenticated;
grant execute on function public.clear_chamber_sensor_choice(text) to authenticated;

notify pgrst, 'reload schema';
