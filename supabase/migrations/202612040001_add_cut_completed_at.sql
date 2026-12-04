alter table public.cuts
  add column if not exists completed_at timestamptz;
