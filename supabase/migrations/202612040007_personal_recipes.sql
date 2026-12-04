create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  cut_type text not null default '' check (length(cut_type) <= 64),
  starting_zone text not null check (starting_zone in ('fridge', 'curing', 'fermentation')),
  cure_method text not null check (cure_method in ('eq_vacuum', 'dry_cure', 'wet_brine')),
  base_weight_g numeric not null check (base_weight_g > 0 and base_weight_g <= 10000000),
  target_min_pct numeric not null check (target_min_pct between 1 and 80),
  target_max_pct numeric not null check (target_max_pct between target_min_pct and 80),
  eq_days integer not null check (eq_days between 1 and 365),
  fermentation_hours integer not null check (fermentation_hours between 1 and 240),
  ingredients jsonb not null default '[]'::jsonb check (
    jsonb_typeof(ingredients) = 'array' and jsonb_array_length(ingredients) <= 40 and length(ingredients::text) <= 12000
  ),
  method text not null default '' check (length(method) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.recipes enable row level security;
revoke all on public.recipes from public, anon;
grant select, insert, update, delete on public.recipes to authenticated;

drop policy if exists "Own recipes" on public.recipes;
create policy "Own recipes" on public.recipes for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists recipes_owner_name on public.recipes (user_id, name);

alter table public.cuts add column if not exists recipe_snapshot jsonb
  check (recipe_snapshot is null or (jsonb_typeof(recipe_snapshot) = 'object' and length(recipe_snapshot::text) <= 25000));

notify pgrst, 'reload schema';
