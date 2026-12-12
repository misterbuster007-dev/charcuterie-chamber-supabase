alter table public.cuts add column if not exists post_cure_eq jsonb;

create or replace function public.track_cut_post_cure_eq()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.zone = 'fridge' and new.sheet_status = 'Post-Cure EQ' then
    if old.zone = 'fridge' and old.sheet_status = 'Post-Cure EQ' and old.status = 'active' then
      new.post_cure_eq := coalesce(old.post_cure_eq, jsonb_build_object(
        'started_at', old.start_date, 'weight_g', old.current_weight_g
      )) || jsonb_build_object('started_at', new.start_date, 'scheduled_at', new.ready_date);
    elsif new.status = 'active' then
      new.post_cure_eq := jsonb_build_object('started_at', new.start_date,
        'scheduled_at', new.ready_date, 'weight_g', new.current_weight_g);
    end if;
    if new.status = 'completed' and old.status = 'active' then
      new.post_cure_eq := coalesce(new.post_cure_eq, '{}'::jsonb)
        || jsonb_build_object('completed_at', new.completed_at);
    end if;
  elsif old.zone = 'fridge' and old.sheet_status = 'Post-Cure EQ' and old.status = 'active' then
    new.post_cure_eq := null;
  end if;
  return new;
end;
$$;

drop trigger if exists track_cut_post_cure_eq on public.cuts;
create trigger track_cut_post_cure_eq before update on public.cuts
for each row execute function public.track_cut_post_cure_eq();
