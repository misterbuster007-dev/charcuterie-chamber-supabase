alter table public.sensor_live_previews
  add column if not exists owner_id uuid references auth.users(id) on delete cascade,
  add column if not exists zone text check (zone in ('fridge', 'curing', 'fermentation'));

create unique index if not exists sensor_live_previews_owner_zone
  on public.sensor_live_previews (owner_id, zone)
  where owner_id is not null;

create or replace function public.publish_sensor_preview(token uuid, sample jsonb)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with updated as (
    update public.sensor_live_previews
    set readings = sample
    where write_hash = sha256(convert_to(token::text, 'UTF8'))
      and (owner_id is not null or expires_at > now())
      and jsonb_typeof(sample) = 'object'
      and length(sample::text) < 1024
    returning 1
  )
  select exists (select 1 from updated);
$$;

create or replace function public.read_sensor_preview(token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select readings from public.sensor_live_previews
  where read_hash = sha256(convert_to(token::text, 'UTF8'))
    and owner_id is null and expires_at > now();
$$;

create or replace function public.link_chamber_sensor(token uuid, chamber_zone text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with linked as (
    update public.sensor_live_previews
    set owner_id = auth.uid(), zone = chamber_zone
    where auth.uid() is not null
      and chamber_zone in ('fridge', 'curing', 'fermentation')
      and read_hash = sha256(convert_to(token::text, 'UTF8'))
      and (owner_id = auth.uid() or (owner_id is null and expires_at > now()))
    returning 1
  )
  select exists (select 1 from linked);
$$;

create or replace function public.list_chamber_sensors()
returns table (zone text, readings jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select zone, readings from public.sensor_live_previews where owner_id = auth.uid();
$$;

create or replace function public.disconnect_chamber_sensor(chamber_zone text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with disconnected as (
    delete from public.sensor_live_previews
    where owner_id = auth.uid() and zone = chamber_zone
    returning 1
  )
  select exists (select 1 from disconnected);
$$;

revoke all on function public.link_chamber_sensor(uuid, text) from public;
revoke all on function public.list_chamber_sensors() from public;
revoke all on function public.disconnect_chamber_sensor(text) from public;
grant execute on function public.link_chamber_sensor(uuid, text) to authenticated;
grant execute on function public.list_chamber_sensors() to authenticated;
grant execute on function public.disconnect_chamber_sensor(text) to authenticated;

notify pgrst, 'reload schema';
