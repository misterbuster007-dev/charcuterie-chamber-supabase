alter table public.cut_batches add column next_piece_number integer not null default 1
  check (next_piece_number > 0);

create table public.cut_batch_piece_numbers (
  batch_id uuid not null,
  user_id uuid not null,
  cut_id uuid not null references public.cuts (id) on delete cascade,
  piece_number integer not null check (piece_number > 0),
  primary key (batch_id, cut_id),
  unique (batch_id, piece_number),
  foreign key (batch_id, user_id) references public.cut_batches (id, user_id) on delete cascade
);
alter table public.cut_batch_piece_numbers enable row level security;
create policy "Owners read their batch piece numbers" on public.cut_batch_piece_numbers
  for select to authenticated using (user_id = auth.uid());
grant select on public.cut_batch_piece_numbers to authenticated;

-- Existing numbered batches retain their original labels. Other batches follow their saved order.
with eligible as (
  select id, batch_id, user_id, sort_order, created_at,
    substring(name from ' #?([1-9][0-9]{0,5})$')::integer as name_number
  from public.cuts where batch_id is not null
), valid_labels as (
  select batch_id from eligible group by batch_id
  having count(distinct name_number) = count(*)
)
insert into public.cut_batch_piece_numbers (batch_id, user_id, cut_id, piece_number)
select e.batch_id, e.user_id, e.id,
  case when v.batch_id is not null then e.name_number
    else row_number() over (partition by e.batch_id order by e.sort_order, e.created_at, e.id)::integer end
from eligible e left join valid_labels v using (batch_id);

update public.cut_batches b
set next_piece_number = values_by_batch.next_number
from (
  select batch_id, max(piece_number) + 1 as next_number
  from public.cut_batch_piece_numbers group by batch_id
) values_by_batch
where b.id = values_by_batch.batch_id;

create function public.assign_cut_batch_piece_number()
returns trigger language plpgsql security definer set search_path = '' as $$
declare assigned_number integer;
begin
  if new.batch_id is null or (tg_op = 'UPDATE' and new.batch_id is not distinct from old.batch_id) then
    return new;
  end if;

  perform 1 from public.cut_batches b
  where b.id = new.batch_id and b.user_id = new.user_id for update;
  if not found then raise exception 'This batch is unavailable.'; end if;
  if exists (
    select from public.cut_batch_piece_numbers n where n.batch_id = new.batch_id and n.cut_id = new.id
  ) then return new; end if;

  update public.cut_batches b set next_piece_number = next_piece_number + 1
  where b.id = new.batch_id and b.user_id = new.user_id
  returning next_piece_number - 1 into assigned_number;
  insert into public.cut_batch_piece_numbers (batch_id, user_id, cut_id, piece_number)
  values (new.batch_id, new.user_id, new.id, assigned_number);
  return new;
end;
$$;
revoke all on function public.assign_cut_batch_piece_number() from public, anon, authenticated;

create trigger assign_cut_batch_piece_number after insert or update of batch_id on public.cuts
for each row execute function public.assign_cut_batch_piece_number();

create or replace function public.group_cuts_into_batch(batch_key uuid, batch_name text, cut_ids uuid[])
returns uuid language plpgsql security invoker set search_path = '' as $$
declare selected_id uuid;
begin
  if auth.uid() is null or coalesce(cardinality(cut_ids), 0) = 0 or cardinality(cut_ids) <>
    (select count(distinct id) from unnest(cut_ids) as u(id)) then
    raise exception 'Select at least one cut.';
  end if;

  insert into public.cut_batches (id, name) values (batch_key, btrim(batch_name))
    on conflict (id) do nothing;
  foreach selected_id in array cut_ids loop
    update public.cuts set batch_id = batch_key, updated_at = now()
    where id = selected_id and user_id = auth.uid() and (batch_id is null or batch_id = batch_key);
    if not found then raise exception 'One or more cuts are unavailable or already in another batch.'; end if;
  end loop;
  return batch_key;
end;
$$;

create function public.move_cut_batch_pieces(batch_key uuid, moves jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  piece_count integer;
  matched integer;
  chosen record;
  old_cut public.cuts%rowtype;
  next_cut public.cuts%rowtype;
  new_log public.weight_logs%rowtype;
begin
  if auth.uid() is null or jsonb_typeof(moves) is distinct from 'array' then
    raise exception 'Invalid batch move.';
  end if;
  piece_count := jsonb_array_length(moves);
  if piece_count not between 1 and 100 or exists (
    select from jsonb_to_recordset(moves) as m(cut_id uuid, patch jsonb)
    where m.cut_id is null or jsonb_typeof(m.patch) is distinct from 'object'
  ) then raise exception 'Invalid batch move.'; end if;

  perform 1 from public.cuts c
  where c.user_id = auth.uid() and c.batch_id = batch_key
    and c.id in (select m.cut_id from jsonb_to_recordset(moves) as m(cut_id uuid))
  order by c.id for update;
  get diagnostics matched = row_count;
  if matched <> piece_count then raise exception 'A selected piece is no longer in this batch.'; end if;

  for chosen in select * from jsonb_to_recordset(moves)
    as m(cut_id uuid, expected_updated_at timestamptz, patch jsonb, log jsonb)
  loop
    select * into old_cut from public.cuts where id = chosen.cut_id and user_id = auth.uid();
    if old_cut.updated_at is distinct from chosen.expected_updated_at then
      raise exception 'A selected piece has changed. Reopen the batch and try again.';
    end if;
    next_cut := jsonb_populate_record(old_cut, chosen.patch);
    update public.cuts set
      chamber_id = next_cut.chamber_id,
      stage = next_cut.stage,
      zone = next_cut.zone,
      status = next_cut.status,
      sheet_status = next_cut.sheet_status,
      cure_method = next_cut.cure_method,
      start_date = next_cut.start_date,
      chamber_start_date = next_cut.chamber_start_date,
      ready_date = next_cut.ready_date,
      start_weight_g = next_cut.start_weight_g,
      current_weight_g = next_cut.current_weight_g,
      green_weight_g = next_cut.green_weight_g,
      target_min_pct = next_cut.target_min_pct,
      target_max_pct = next_cut.target_max_pct,
      fermentation_target_hours = next_cut.fermentation_target_hours,
      fermentation_started_at = next_cut.fermentation_started_at,
      last_fermentation_started_at = next_cut.last_fermentation_started_at,
      initial_stages = next_cut.initial_stages,
      eq_rests = next_cut.eq_rests,
      next_weigh_in_date = next_cut.next_weigh_in_date,
      completed_at = next_cut.completed_at,
      notes = next_cut.notes,
      updated_at = now()
    where id = chosen.cut_id and user_id = auth.uid();

    if chosen.log is not null then
      new_log := jsonb_populate_record(null::public.weight_logs, chosen.log);
      if new_log.logged_date is null or new_log.weight_g is null or new_log.weight_g <= 0
        or new_log.weight_g >= 'Infinity'::numeric then
        raise exception 'Enter a positive weight for each selected piece.';
      end if;
      insert into public.weight_logs (cut_id, user_id, logged_date, weight_g, note)
      values (chosen.cut_id, auth.uid(), new_log.logged_date, new_log.weight_g, new_log.note);
    end if;
  end loop;
  return piece_count;
end;
$$;
revoke all on function public.move_cut_batch_pieces(uuid, jsonb) from public, anon;
grant execute on function public.move_cut_batch_pieces(uuid, jsonb) to authenticated;
