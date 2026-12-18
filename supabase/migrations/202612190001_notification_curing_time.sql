alter table public.notification_settings
  add column if not exists curing_target_time time not null default '09:00';

notify pgrst, 'reload schema';