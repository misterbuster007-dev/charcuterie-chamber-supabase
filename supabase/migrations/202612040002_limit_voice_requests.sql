create table if not exists public.voice_daily_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_date date not null,
  requests integer not null check (requests > 0),
  primary key (user_id, usage_date)
);

alter table public.voice_daily_usage enable row level security;
revoke all on public.voice_daily_usage from anon, authenticated;

create or replace function public.reserve_voice_request()
returns boolean
language sql
security definer
set search_path = ''
as $$
  with reserved as (
    insert into public.voice_daily_usage (user_id, usage_date, requests)
    select auth.uid(), (now() at time zone 'UTC')::date, 1
    where auth.uid() is not null
    on conflict (user_id, usage_date) do update
      set requests = public.voice_daily_usage.requests + 1
      where public.voice_daily_usage.requests < 20
    returning 1
  )
  select exists (select 1 from reserved);
$$;

revoke all on function public.reserve_voice_request() from public, anon;
grant execute on function public.reserve_voice_request() to authenticated;
