alter table public.ewelink_states
  add column if not exists return_to_charcuterie_hub boolean not null default false;
