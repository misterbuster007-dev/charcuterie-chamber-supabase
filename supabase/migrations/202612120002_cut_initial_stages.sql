alter table public.cuts add column initial_stages jsonb not null default '[]'::jsonb
  check (jsonb_typeof(initial_stages) = 'array');
