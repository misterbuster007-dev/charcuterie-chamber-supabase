alter table public.cuts add column fermentation_ph jsonb not null default '[]'::jsonb
  check (jsonb_typeof(fermentation_ph) = 'array');
