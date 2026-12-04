create table if not exists public.sensor_live_previews (
  read_hash bytea primary key,
  write_hash bytea unique not null,
  expires_at timestamptz not null,
  readings jsonb not null default '{}'::jsonb
);

alter table public.sensor_live_previews enable row level security;
revoke all on public.sensor_live_previews from public, anon, authenticated;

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
      and expires_at > now()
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
  where read_hash = sha256(convert_to(token::text, 'UTF8')) and expires_at > now();
$$;

revoke all on function public.publish_sensor_preview(uuid, jsonb) from public;
revoke all on function public.read_sensor_preview(uuid) from public;
grant execute on function public.publish_sensor_preview(uuid, jsonb) to anon, authenticated;
grant execute on function public.read_sensor_preview(uuid) to anon, authenticated;
