alter table public.recipes drop constraint recipes_fermentation_hours_check;
alter table public.recipes add constraint recipes_fermentation_hours_check check (
  fermentation_hours between 0 and 240
  and (starting_zone <> 'fermentation' or fermentation_hours > 0)
);
