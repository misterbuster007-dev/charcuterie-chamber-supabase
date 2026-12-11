create function public.reorder_chamber_cuts(chamber_tab text, ordered_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed integer;
begin
  if auth.uid() is null or chamber_tab not in ('fridge', 'fermentation', 'curing', 'completed')
    or coalesce(cardinality(ordered_ids), 0) = 0 then
    raise exception 'Invalid chamber order';
  end if;

  update public.cuts as cut
  set sort_order = order_entry.position, updated_at = now()
  from unnest(ordered_ids) with ordinality as order_entry(id, position)
  where cut.id = order_entry.id and cut.user_id = auth.uid()
    and (case when chamber_tab = 'completed' then cut.status = 'completed'
          else cut.status = 'active' and cut.zone = chamber_tab end);

  get diagnostics changed = row_count;
  if changed <> cardinality(ordered_ids) then
    raise exception 'The chamber changed. Refresh and retry the reorder.';
  end if;
end;
$$;

revoke all on function public.reorder_chamber_cuts(text, uuid[]) from public, anon;
grant execute on function public.reorder_chamber_cuts(text, uuid[]) to authenticated;
