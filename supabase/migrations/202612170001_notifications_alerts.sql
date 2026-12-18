-- Notification settings, chamber alert settings, push tokens and alert episodes.

create table if not exists public.notification_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  push_enabled boolean not null default true,
  email_enabled boolean not null default false,
  email text,
  eq_enabled boolean not null default true,
  eq_time time not null default '09:00',
  fermentation_enabled boolean not null default true,
  weighin_enabled boolean not null default true,
  weighin_time time not null default '09:00',
  curing_target_enabled boolean not null default true,
  timezone text not null default 'UTC',
  updated_at timestamptz not null default now()
);

alter table public.notification_settings enable row level security;
create policy "notification_settings own rows"
  on public.notification_settings for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.chamber_alert_settings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  chamber_id uuid not null references public.chambers(id) on delete cascade,
  enabled boolean not null default true,
  humidity_enabled boolean not null default true,
  humidity_margin numeric not null default 0,
  humidity_wait_minutes int not null default 20 check (humidity_wait_minutes >= 1),
  temperature_enabled boolean not null default true,
  temperature_margin numeric not null default 0,
  temperature_wait_minutes int not null default 10 check (temperature_wait_minutes >= 1),
  sensor_silent_enabled boolean not null default true,
  sensor_silent_wait_minutes int not null default 15 check (sensor_silent_wait_minutes >= 1),
  repeat_minutes int not null default 60 check (repeat_minutes = 0 or repeat_minutes >= 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, chamber_id)
);

alter table public.chamber_alert_settings enable row level security;
create policy "chamber_alert_settings own rows"
  on public.chamber_alert_settings for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token text not null unique,
  platform text not null default 'android',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.push_tokens enable row level security;
create policy "push_tokens own rows"
  on public.push_tokens for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.alert_episodes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  chamber_id uuid references public.chambers(id) on delete cascade,
  kind text not null check (kind in ('humidity', 'temperature', 'sensor_silent')),
  status text not null default 'open' check (status in ('open', 'cleared')),
  started_at timestamptz not null default now(),
  cleared_at timestamptz,
  last_notified_at timestamptz,
  repeat_minutes int not null default 0,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.alert_episodes enable row level security;
create policy "alert_episodes own rows"
  on public.alert_episodes for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['notification_settings','chamber_alert_settings','push_tokens','alert_episodes'] loop
    execute format('drop trigger if exists %I_touch_updated_at on public.%I', t, t);
    execute format('create trigger %I_touch_updated_at before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end;
$$;

-- pg_cron job calling the evaluate-chamber-alerts edge function every minute.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('evaluate-chamber-alerts', '* * * * *', $job$
  select net.http_post(
    url := 'https://oyczcgimdegxnlvlqqww.supabase.co/functions/v1/evaluate-chamber-alerts',
    headers := jsonb_build_object('content-type', 'application/json', 'x-alert-cron-secret', decrypted_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets where name = 'alert_cron_secret';
$job$);

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.notification_settings, public.chamber_alert_settings, public.push_tokens, public.alert_episodes to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;

notify pgrst, 'reload schema';
