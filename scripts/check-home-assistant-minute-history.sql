-- Run inside a transaction and roll it back to keep test readings out of production.
do $$
declare
  owner_key uuid := gen_random_uuid();
  source_key uuid;
  writer_key uuid;
  source_provider text;
  observed_at timestamptz :=
    date_bin(interval '5 minutes', now(), '2000-01-01 00:00:00+00'::timestamptz) - interval '9 minutes';
  current_bucket timestamptz :=
    date_bin(interval '1 minute', statement_timestamp(), '2000-01-01 00:00:00+00'::timestamptz);
  expected_buckets timestamptz[];
  reading jsonb;
begin
  insert into auth.users (id) values (owner_key);
  foreach source_provider in array array['home-assistant', 'ewelink'] loop
    writer_key := gen_random_uuid();
    insert into public.home_assistant_sources (owner_id, provider, write_hash)
    values (owner_key, source_provider, sha256(convert_to(writer_key::text, 'UTF8')))
    returning id into source_key;

    reading := jsonb_build_object('id', 'sensor.fixture', 'kind', 'temperature',
      'value', 12.5, 'measuredAt', observed_at);
    if source_provider = 'home-assistant' then
      insert into public.chamber_sensor_history (source_id, entity_id, bucket, measured_at, sampled_at, value)
      values (source_key, 'sensor.fixture', current_bucket - interval '1 minute',
        observed_at, current_bucket - interval '1 minute', 12.5);
      expected_buckets := array[current_bucket - interval '1 minute', current_bucket];
    else
      expected_buckets := array[observed_at, observed_at + interval '1 minute'];
    end if;
    if not public.publish_home_assistant_sensors(writer_key, jsonb_build_array(reading))
      or not public.publish_home_assistant_sensors(writer_key,
        jsonb_build_array(reading || jsonb_build_object('measuredAt', observed_at + interval '1 minute')))
      or not public.publish_home_assistant_sensors(writer_key, jsonb_build_array(reading)) then
      raise exception 'Fixture publish failed for %', source_provider;
    end if;

    if (select array_agg(bucket order by bucket) from public.chamber_sensor_history where source_id = source_key)
      is distinct from expected_buckets then
      raise exception 'Expected exactly two consecutive minute buckets for %', source_provider;
    end if;
    if source_provider = 'home-assistant' and not exists (
      select from public.chamber_sensor_history where source_id = source_key
      and bucket = current_bucket and sampled_at = statement_timestamp()
      and measured_at = observed_at + interval '1 minute'
    ) then
      raise exception 'Expected the newest observation timestamp and separate sample time';
    end if;
    if source_provider = 'home-assistant' then
      insert into public.chamber_sensor_assignments
        (owner_id, zone, source_id, temperature_id, humidity_id, assigned_at)
      values (owner_key, 'curing', source_key, 'sensor.fixture', 'sensor.fixture_humidity', current_bucket);
      perform set_config('request.jwt.claim.sub', owner_key::text, true);
      if jsonb_array_length(public.read_chamber_sensor_history(
        'curing', 'temperature', current_bucket - interval '1 minute'
      )) <> 1 then
        raise exception 'Expected only the minute sampled after this chamber assignment';
      end if;
    end if;
  end loop;
  raise notice 'PASS: Home Assistant and eWeLink store consecutive minute buckets and deduplicate repeats';
end;
$$;
