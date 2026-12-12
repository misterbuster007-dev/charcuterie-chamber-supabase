alter table public.cuts add column original_start_date date;

-- Existing cuts keep the earliest stage date still present in their records.
update public.cuts c
set original_start_date = least(
  c.start_date,
  c.chamber_start_date,
  timezone('UTC', c.last_fermentation_started_at)::date,
  (select min(left(st.entry->>'started_at', 10))::date
   from jsonb_array_elements(coalesce(c.initial_stages, '[]'::jsonb)) as st(entry)
   where left(st.entry->>'started_at', 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);

create function public.capture_cut_original_start()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.original_start_date := coalesce(new.original_start_date, new.start_date);
  return new;
end;
$$;

create trigger capture_cut_original_start before insert on public.cuts
for each row execute function public.capture_cut_original_start();

create or replace function public.track_cut_post_cure_eq()
returns trigger language plpgsql set search_path = '' as $$
declare
  entry_weight jsonb;
begin
  if new.zone = 'fridge' and new.sheet_status = 'Post-Cure EQ' then
    if old.zone = 'fridge' and old.sheet_status = 'Post-Cure EQ' and old.status = 'active' then
      new.post_cure_eq := coalesce(old.post_cure_eq, jsonb_build_object(
        'started_at', old.start_date, 'weight_g', old.current_weight_g
      )) || jsonb_build_object('started_at', new.start_date, 'scheduled_at', new.ready_date);
    elsif new.status = 'active' then
      if old.zone = 'fridge' and old.sheet_status = 'Mid-Cure EQ' and old.status = 'active' then
        select entry->'weight' into entry_weight
        from jsonb_array_elements(coalesce(old.eq_rests, '[]'::jsonb)) with ordinality as rest(entry, position)
        where coalesce(entry->>'returned', '') = ''
          and jsonb_typeof(entry->'weight') = 'number'
        order by position desc
        limit 1;
      end if;
      new.post_cure_eq := jsonb_build_object('started_at', new.start_date,
        'scheduled_at', new.ready_date, 'weight_g', coalesce(entry_weight, to_jsonb(new.current_weight_g)));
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
