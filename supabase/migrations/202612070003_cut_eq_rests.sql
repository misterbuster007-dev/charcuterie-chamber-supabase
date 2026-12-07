alter table public.cuts add column eq_rests jsonb not null default '[]'::jsonb
  check (jsonb_typeof(eq_rests) = 'array');
