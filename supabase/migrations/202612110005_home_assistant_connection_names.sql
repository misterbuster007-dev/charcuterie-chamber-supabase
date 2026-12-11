create function public.create_named_home_assistant_pairing(source_name text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  name text := nullif(btrim(source_name), '');
  code uuid;
begin
  if length(name) > 60 then raise exception 'Connection name must be 60 characters or fewer'; end if;
  code := public.create_home_assistant_pairing();
  update public.home_assistant_sources
  set display_name = name
  where owner_id = auth.uid() and pairing_hash = sha256(convert_to(code::text, 'UTF8'));
  return code;
end;
$$;

create function public.rename_home_assistant_connection(bridge_id uuid, source_name text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare name text := nullif(btrim(source_name), '');
begin
  if length(name) > 60 then raise exception 'Connection name must be 60 characters or fewer'; end if;
  update public.home_assistant_sources
  set display_name = name
  where id = bridge_id and owner_id = auth.uid()
    and provider = 'home-assistant' and write_hash is not null;
  return found;
end;
$$;

revoke all on function public.create_named_home_assistant_pairing(text) from public, anon;
revoke all on function public.rename_home_assistant_connection(uuid, text) from public, anon;
grant execute on function public.create_named_home_assistant_pairing(text) to authenticated;
grant execute on function public.rename_home_assistant_connection(uuid, text) to authenticated;
notify pgrst, 'reload schema';
