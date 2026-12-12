create table public.cut_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  unique (id, user_id)
);

alter table public.cut_batches enable row level security;
create policy "Owners manage their cut batches" on public.cut_batches
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.cut_batches to authenticated;

alter table public.cuts add column batch_id uuid;
alter table public.cuts add constraint cuts_batch_owner_fkey
  foreign key (batch_id, user_id) references public.cut_batches (id, user_id) on delete set null (batch_id);
create index cuts_batch_id_idx on public.cuts (batch_id);

create function public.group_cuts_into_batch(batch_key uuid, batch_name text, cut_ids uuid[])
returns uuid language plpgsql security invoker set search_path = '' as $$
declare changed integer;
begin
  if auth.uid() is null or coalesce(cardinality(cut_ids), 0) = 0 then
    raise exception 'Select at least one cut.';
  end if;

  insert into public.cut_batches (id, name) values (batch_key, btrim(batch_name))
    on conflict (id) do nothing;
  update public.cuts
  set batch_id = batch_key, updated_at = now()
  where id = any(cut_ids) and user_id = auth.uid() and (batch_id is null or batch_id = batch_key);
  get diagnostics changed = row_count;
  if changed <> cardinality(cut_ids) then
    raise exception 'One or more cuts are unavailable or already in another batch.';
  end if;
  return batch_key;
end;
$$;

create table public.batch_weigh_in_requests (
  id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  payload jsonb not null,
  primary key (id, user_id)
);
alter table public.batch_weigh_in_requests enable row level security;
create policy "Owners read their batch weigh-in requests" on public.batch_weigh_in_requests
  for select to authenticated using (user_id = auth.uid());
create policy "Owners record their batch weigh-in requests" on public.batch_weigh_in_requests
  for insert to authenticated with check (user_id = auth.uid());
grant select, insert on public.batch_weigh_in_requests to authenticated;

create function public.add_batch_weight_logs(batch_key uuid, weigh_date date, weights jsonb, request_key uuid)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  request_payload jsonb := jsonb_build_array(batch_key, weigh_date, weights);
  piece_count integer;
  changed integer;
begin
  if auth.uid() is null or weigh_date is null or jsonb_typeof(weights) is distinct from 'array' then
    raise exception 'Invalid batch weigh-in.';
  end if;
  piece_count := jsonb_array_length(weights);
  if piece_count not between 1 and 100 or exists (
    select from jsonb_to_recordset(weights) as w(cut_id uuid, weight_g numeric)
    where w.cut_id is null or w.weight_g is null or w.weight_g <= 0 or w.weight_g >= 'Infinity'::numeric
  ) then
    raise exception 'Enter a positive weight for each selected cut.';
  end if;

  insert into public.batch_weigh_in_requests (id, payload) values (request_key, request_payload)
    on conflict (id, user_id) do nothing;
  if not found then
    if not exists (
      select from public.batch_weigh_in_requests where id = request_key
      and user_id = auth.uid() and payload = request_payload
    ) then
      raise exception 'This request was already used. Reopen the weigh-in form.';
    end if;
    return piece_count;
  end if;

  perform 1 from public.cuts c
  where c.user_id = auth.uid() and c.batch_id = batch_key and c.zone = 'curing' and c.status = 'active'
    and (c.chamber_start_date is null or c.chamber_start_date <= weigh_date)
    and c.id in (select w.cut_id from jsonb_to_recordset(weights) as w(cut_id uuid))
  order by c.id for update;
  get diagnostics changed = row_count;
  if changed <> piece_count then
    raise exception 'A selected cut is no longer available for this weigh-in.';
  end if;

  insert into public.weight_logs (cut_id, user_id, logged_date, weight_g, note)
  select w.cut_id, auth.uid(), weigh_date, w.weight_g, 'Logged weight update'
  from jsonb_to_recordset(weights) as w(cut_id uuid, weight_g numeric);

  update public.cuts c
  set current_weight_g = (
    select l.weight_g from public.weight_logs l
    where l.cut_id = c.id and l.user_id = auth.uid()
    order by l.logged_date desc, l.created_at desc, l.id desc limit 1
  ), updated_at = now()
  where c.user_id = auth.uid()
    and c.id in (select w.cut_id from jsonb_to_recordset(weights) as w(cut_id uuid));
  return piece_count;
end;
$$;

revoke all on function public.group_cuts_into_batch(uuid, text, uuid[]) from public, anon;
revoke all on function public.add_batch_weight_logs(uuid, date, jsonb, uuid) from public, anon;
grant execute on function public.group_cuts_into_batch(uuid, text, uuid[]) to authenticated;
grant execute on function public.add_batch_weight_logs(uuid, date, jsonb, uuid) to authenticated;
