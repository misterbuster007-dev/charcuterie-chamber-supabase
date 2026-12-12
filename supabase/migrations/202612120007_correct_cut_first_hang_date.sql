create function public.correct_cut_first_hang_date(
  cut_key uuid,
  old_hang date,
  new_hang date,
  baseline_log_key uuid,
  expected_update timestamptz,
  corrected_stages jsonb,
  original_date date
)
returns date language plpgsql security invoker set search_path = '' as $$
declare
  subject public.cuts%rowtype;
begin
  if auth.uid() is null or old_hang is null or new_hang is null or
    jsonb_typeof(corrected_stages) is distinct from 'array' then
    raise exception 'Invalid first-hang correction.';
  end if;

  select c.* into subject
    from public.cuts c where c.id = cut_key and c.user_id = auth.uid()
    for update;
  if not found or subject.updated_at is distinct from expected_update or
    coalesce(subject.chamber_start_date, case when subject.zone = 'curing' then subject.start_date end)
      is distinct from old_hang or subject.zone = 'fermentation' or coalesce(subject.eq_only, false) or
    coalesce(subject.start_weight_g, 0) <= 0 then
    raise exception 'This cut changed. Reopen its history and try again.';
  end if;

  if baseline_log_key is not null then
    update public.weight_logs
      set logged_date = new_hang
      where id = baseline_log_key and cut_id = cut_key and user_id = auth.uid()
        and logged_date = old_hang and (note in ('Initial weight logged', 'Initial hang weight')
          or note ~ '^Hung after (eq_vacuum|dry_cure|wet_brine|EQ cure)$');
    if not found then
      raise exception 'The first-hang weigh-in changed. Reopen its history and try again.';
    end if;
  end if;

  update public.cuts
    set chamber_start_date = new_hang,
      start_date = case when subject.zone = 'curing' then new_hang else subject.start_date end,
      initial_stages = corrected_stages,
      original_start_date = coalesce(original_date, subject.original_start_date),
      updated_at = now()
    where id = cut_key and user_id = auth.uid();
  return new_hang;
end;
$$;

revoke all on function public.correct_cut_first_hang_date(uuid, date, date, uuid, timestamptz, jsonb, date)
  from public, anon;
grant execute on function public.correct_cut_first_hang_date(uuid, date, date, uuid, timestamptz, jsonb, date)
  to authenticated;
