alter table public.home_assistant_sources add column provider text not null default 'home-assistant';
alter table public.home_assistant_sources add column display_name text;
create table public.ewelink_states (
  state uuid primary key,
  owner_id uuid not null references auth.users on delete cascade,
  expires_at timestamptz not null default now() + interval '10 minutes'
);
create table public.ewelink_devices (
  source_id uuid primary key references public.home_assistant_sources on delete cascade,
  owner_id uuid not null references auth.users on delete cascade,
  region text not null,
  device_id text not null,
  writer uuid not null,
  access_token text not null,
  refresh_token text not null,
  unique (owner_id, region, device_id)
);
alter table public.ewelink_states enable row level security;
alter table public.ewelink_devices enable row level security;
revoke all on public.ewelink_states, public.ewelink_devices from public, anon, authenticated;
grant select, insert, update, delete on public.ewelink_states, public.ewelink_devices to service_role;
create function public.save_ewelink_device(owner uuid, region_name text, device text, label text, access_key text, refresh_key text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare source uuid;
  writer_key uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(owner::text, 0));
  select source_id, writer into source, writer_key from public.ewelink_devices
    where owner_id = owner and region = region_name and device_id = device;
  if source is null then
    writer_key := gen_random_uuid();
    insert into public.home_assistant_sources(owner_id, provider, display_name, write_hash)
    values(owner, 'ewelink', label, sha256(convert_to(writer_key::text, 'UTF8'))) returning id into source;
    insert into public.ewelink_devices values(source, owner, region_name, device, writer_key, access_key, refresh_key);
  else
    update public.home_assistant_sources set display_name = label, write_hash = sha256(convert_to(writer_key::text, 'UTF8'))
    where id = source;
    update public.ewelink_devices set access_token = access_key, refresh_token = refresh_key where source_id = source;
  end if;
  return writer_key;
end;
$$;
revoke all on function public.save_ewelink_device(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.save_ewelink_device(uuid,text,text,text,text,text) to service_role;
drop function public.list_home_assistant_sources();
create function public.list_home_assistant_sources()
returns table (id uuid, sensors jsonb, published_at timestamptz, provider text, display_name text)
language sql stable security definer set search_path = ''
as $$
  select id, sensors, published_at, provider, display_name from public.home_assistant_sources
  where owner_id = auth.uid() and write_hash is not null order by id;
$$;
revoke all on function public.list_home_assistant_sources() from public;
grant execute on function public.list_home_assistant_sources() to authenticated;
create function public.active_ewelink_devices()
returns setof public.ewelink_devices language sql stable security definer set search_path = ''
as $$
  select d.* from public.ewelink_devices d
  join public.home_assistant_sources s on s.id = d.source_id and s.write_hash is not null
  where exists (select 1 from public.chamber_sensor_choices c where c.source_id = s.id);
$$;
revoke all on function public.active_ewelink_devices() from public, anon, authenticated;
grant execute on function public.active_ewelink_devices() to service_role;
create or replace function public.publish_home_assistant_sensors(token uuid, sample jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare bridge uuid; bucket_size interval;
begin
  if jsonb_typeof(sample) is distinct from 'array' or length(sample::text) >= 32768 then return false; end if;
  update public.home_assistant_sources
  set sensors = sample, published_at = now()
  where write_hash = sha256(convert_to(token::text, 'UTF8'))
  returning id, case when provider = 'ewelink' then interval '1 minute' else interval '5 minutes' end into bridge, bucket_size;
  if bridge is null then return false; end if;

  insert into public.chamber_sensor_history (source_id, entity_id, bucket, measured_at, value)
  select distinct on (reading->>'id', date_bin(bucket_size, seen_at, '2000-01-01 00:00:00+00'::timestamptz))
    bridge, reading->>'id', date_bin(bucket_size, seen_at, '2000-01-01 00:00:00+00'::timestamptz),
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
  order by reading->>'id', date_bin(bucket_size, seen_at, '2000-01-01 00:00:00+00'::timestamptz), seen_at desc
  on conflict (source_id, entity_id, bucket) do update
  set measured_at = excluded.measured_at, value = excluded.value
  where public.chamber_sensor_history.measured_at < excluded.measured_at;

  delete from public.chamber_sensor_history where source_id = bridge and bucket < now() - interval '30 days';
  return true;
end;
$$;



create or replace function public.clear_revoked_ewelink_device()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.ewelink_devices where source_id = new.id;
  return new;
end;
$$;
revoke all on function public.clear_revoked_ewelink_device() from public, anon, authenticated;
create trigger clear_revoked_ewelink_device
after update of write_hash on public.home_assistant_sources
for each row when (old.provider = 'ewelink' and old.write_hash is not null and new.write_hash is null)
execute function public.clear_revoked_ewelink_device();

create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('ewelink-minute-readings', '* * * * *', $job$
  select net.http_post(
    url := 'https://oyczcgimdegxnlvlqqww.supabase.co/functions/v1/ewelink-oauth',
    headers := jsonb_build_object('content-type', 'application/json', 'x-ewelink-cron-secret', decrypted_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets where name = 'ewelink_cron_secret';
$job$);
notify pgrst, 'reload schema';
