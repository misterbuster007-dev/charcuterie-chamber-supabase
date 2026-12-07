alter table public.cuts add column if not exists next_weigh_in_date date;

create or replace function public.clear_cut_weigh_in_reminder()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(new.note, '') in ('Initial weight logged', 'Initial hang weight', 'Initial fermentation weight')
    or coalesce(new.note, '') like 'Hung after %'
    or exists (
      select 1 from public.weight_logs
      where cut_id = new.cut_id and user_id = new.user_id and logged_date > new.logged_date
    ) then
    return new;
  end if;
  update public.cuts
  set next_weigh_in_date = null
  where id = new.cut_id and user_id = new.user_id and next_weigh_in_date is not null;
  return new;
end;
$$;

drop trigger if exists clear_cut_weigh_in_reminder on public.weight_logs;
create trigger clear_cut_weigh_in_reminder
after insert on public.weight_logs
for each row execute function public.clear_cut_weigh_in_reminder();
