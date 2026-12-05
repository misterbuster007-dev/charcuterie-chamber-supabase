create or replace function public.create_home_assistant_pairing()
returns uuid language plpgsql security definer set search_path = ''
as $$
declare code uuid := gen_random_uuid();
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  delete from public.home_assistant_sources
  where owner_id = auth.uid() and pairing_hash is not null and write_hash is null;
  if (select count(*) from public.home_assistant_sources
      where owner_id = auth.uid() and write_hash is not null) >= 8 then
    raise exception 'Connection limit reached';
  end if;
  insert into public.home_assistant_sources (owner_id, pairing_hash)
  values (auth.uid(), sha256(convert_to(code::text, 'UTF8')));
  return code;
end;
$$;

create or replace function public.save_chamber_sensor_choice(
  chamber_zone text, bridge_id uuid, temp_entity text, humidity_entity text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or chamber_zone not in ('fridge', 'curing', 'fermentation') then return false; end if;
  perform 1 from public.home_assistant_sources s
  where s.id = bridge_id and s.owner_id = auth.uid() and s.write_hash is not null
    and s.sensors @> jsonb_build_array(jsonb_build_object('id', temp_entity, 'kind', 'temperature'))
    and s.sensors @> jsonb_build_array(jsonb_build_object('id', humidity_entity, 'kind', 'humidity'))
  for update;
  if not found then return false; end if;
  insert into public.chamber_sensor_choices (owner_id, zone, source_id, temperature_id, humidity_id)
  values (auth.uid(), chamber_zone, bridge_id, temp_entity, humidity_entity)
  on conflict (owner_id, zone) do update
  set source_id = excluded.source_id, temperature_id = excluded.temperature_id, humidity_id = excluded.humidity_id;
  return true;
end;
$$;

create function public.remove_home_assistant_connection(bridge_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.home_assistant_sources
  where id = bridge_id and owner_id = auth.uid() and write_hash is not null
  for update;
  if not found then return false; end if;

  if exists (select 1 from public.chamber_sensor_choices where source_id = bridge_id) then
    raise exception 'This connection is still assigned to a chamber. Switch that chamber to another connection or disconnect its feed first.';
  end if;

  -- Keep the source row so existing history is not deleted by the foreign key.
  update public.home_assistant_sources set write_hash = null where id = bridge_id;
  return true;
end;
$$;

revoke all on function public.remove_home_assistant_connection(uuid) from public, anon;
grant execute on function public.remove_home_assistant_connection(uuid) to authenticated;
