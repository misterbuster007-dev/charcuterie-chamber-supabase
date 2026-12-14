import { createClient } from 'npm:@supabase/supabase-js@2';

const appOrigin = 'https://charcuterie-chamber-supabase.onrender.com';
const projectUrl = Deno.env.get('SUPABASE_URL')!;
const redirectUrl = projectUrl + '/functions/v1/ewelink-oauth';
const regions = {
  eu: 'https://eu-apia.coolkit.cc',
  us: 'https://us-apia.coolkit.cc',
  as: 'https://as-apia.coolkit.cc',
  cn: 'https://cn-apia.coolkit.cn',
} as const;
type Region = keyof typeof regions;
type Params = { currentTemperature?: string | number; currentHumidity?: string | number };
type Device = { source_id: string; region: Region; device_id: string; writer: string; access_token: string; refresh_token: string };

const headers = {
  'Access-Control-Allow-Origin': appOrigin,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};
const respond = (message: string, status = 200) => new Response(message, { status, headers });
const encoder = new TextEncoder();
const nonce = () => crypto.randomUUID().replaceAll('-', '').slice(0, 8);
const delay = () => new Promise(resolve => setTimeout(resolve, 1000));

function sample(params?: Params) {
  const temperature = params?.currentTemperature;
  const humidity = params?.currentHumidity;
  if (temperature == null || humidity == null || temperature === '' || humidity === '') return [];
  const celsius = Number(temperature);
  const rh = Number(humidity);
  if (!Number.isFinite(celsius) || !Number.isFinite(rh) || rh < 0 || rh > 100) return [];
  const measuredAt = new Date().toISOString();
  return [
    { id: 'sensor.ewelink_temperature', kind: 'temperature', name: 'Temperature', value: celsius, unit: '°C', measuredAt },
    { id: 'sensor.ewelink_humidity', kind: 'humidity', name: 'Humidity', value: rh, unit: '%', measuredAt },
  ];
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers });
  const appId = Deno.env.get('EWELINK_APP_ID');
  const secret = Deno.env.get('EWELINK_APP_SECRET');
  if (!appId || !secret) return respond('eWeLink configuration is incomplete.', 503);
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(projectUrl, serviceKey);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sign = async (value: string) => btoa(String.fromCharCode(...new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(value)),
  )));
  const api = async (url: URL, authorization: string, body?: string) => {
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET', body, redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', 'X-CK-Appid': appId, 'X-CK-Nonce': nonce(), Authorization: authorization },
    });
    const result = await response.json();
    return { ...result, ok: response.ok };
  };
  const publish = async (writer: string, readings: ReturnType<typeof sample>) => {
    const { data, error } = await admin.rpc('publish_home_assistant_sensors', { token: writer, sample: readings });
    return !error && data === true;
  };

  try {
    if (request.method === 'POST') {
      const cronSecret = Deno.env.get('EWELINK_CRON_SECRET');
      if (cronSecret && request.headers.get('x-ewelink-cron-secret') === cronSecret) {
        const { data, error } = await admin.rpc('active_ewelink_devices');
        if (error) return respond('Device lookup failed.', 502);
        let saved = 0;
        const refreshed = new Map<string, string>();
        for (const device of data as Device[]) {
          try {
            const url = new URL('/v2/device/thing/status', regions[device.region]);
            url.search = new URLSearchParams({ type: '1', id: device.device_id }).toString();
            let access = refreshed.get(device.refresh_token) ?? device.access_token;
            let result = await api(url, 'Bearer ' + access);
            if (result.error === 402) {
              await delay();
              const renewal = await api(new URL('/v2/user/refresh', regions[device.region]), 'Bearer ' + access, JSON.stringify({ rt: device.refresh_token }));
              if (!renewal.ok || renewal.error !== 0 || !renewal.data?.at || !renewal.data?.rt) continue;
              const { error: saveError } = await admin.from('ewelink_devices')
                .update({ access_token: renewal.data.at, refresh_token: renewal.data.rt })
                .eq('refresh_token', device.refresh_token).eq('region', device.region);
              if (saveError) continue;
              access = renewal.data.at;
              refreshed.set(device.refresh_token, access);
              await delay();
              result = await api(url, 'Bearer ' + access);
            }
            const readings = sample(result.data?.params);
            if (result.ok && result.error === 0 && result.data?.online !== false && readings.length && await publish(device.writer, readings)) saved++;
          } catch {
            // Keep the previous snapshot and leave a gap in history.
          } finally {
            await delay();
          }
        }
        return Response.json({ checked: data.length, saved }, { headers });
      }

      const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
      if (!token) return respond('Sign in to Curing Chamber first.', 401);
      const { data: { user }, error } = await createClient(projectUrl, Deno.env.get('SUPABASE_ANON_KEY')!).auth.getUser(token);
      if (error || !user) return respond('Sign in to Curing Chamber first.', 401);
      const input = await request.json().catch(() => null);
      const state = crypto.randomUUID();
      await admin.from('ewelink_states').delete().lt('expires_at', new Date().toISOString());
      const { error: stateError } = await admin.from('ewelink_states').insert({
        state,
        owner_id: user.id,
        return_to_android: input?.returnTo === 'android',
        return_to_charcuterie_hub: input?.returnTo === 'android-charcuterie-hub',
      });
      if (stateError) return respond('Could not start eWeLink sign-in.', 502);
      const seq = String(Date.now());
      const url = new URL('https://c2ccdn.coolkit.cc/oauth/index.html');
      url.search = new URLSearchParams({
        clientId: appId, seq, authorization: await sign(appId + '_' + seq),
        redirectUrl, state, nonce: nonce(), grantType: 'authorization_code', showQRCode: 'false',
      }).toString();
      return Response.json({ url: url.href }, { headers });
    }

    if (request.method !== 'GET') return respond('Method not allowed.', 405);
    const query = new URL(request.url).searchParams;
    const state = query.get('state');
    const code = query.get('code');
    const region = query.get('region') as Region;
    if (!state?.match(/^[0-9a-f-]{36}$/i) || !code || !Object.hasOwn(regions, region)) return respond('Start sign-in from Curing Chamber.', 400);
    const { data: session, error: stateError } = await admin.from('ewelink_states').delete()
      .eq('state', state).gt('expires_at', new Date().toISOString())
      .select('owner_id, return_to_android, return_to_charcuterie_hub').maybeSingle();
    if (stateError || !session) return respond('This sign-in link expired or was already used. Start again from Curing Chamber.', 400);

    const body = JSON.stringify({ code, redirectUrl, grantType: 'authorization_code' });
    const tokens = await api(new URL('/v2/user/oauth/token', regions[region]), 'Sign ' + await sign(body), body);
    const { accessToken, refreshToken } = tokens.data ?? {};
    if (!tokens.ok || tokens.error !== 0 || !accessToken || !refreshToken) return respond('eWeLink authorization failed. Start again from Curing Chamber.', 502);
    await delay();
    const devices = await api(new URL('/v2/device/thing', regions[region]), 'Bearer ' + accessToken);
    if (!devices.ok || devices.error !== 0 || !Array.isArray(devices.data?.thingList)) return respond('Device discovery failed. Start again from Curing Chamber.', 502);
    let linked = 0;
    for (const item of devices.data.thingList) {
      const device = item.itemData;
      const readings = sample(device?.params);
      if (!device?.deviceid || !readings.length) continue;
      const { data: writer, error } = await admin.rpc('save_ewelink_device', {
        owner: session.owner_id, region_name: region, device: device.deviceid,
        label: device.name || device.productModel || 'eWeLink sensor', access_key: accessToken, refresh_key: refreshToken,
      });
      if (error || !await publish(writer, readings)) return respond('Could not save your eWeLink sensor. Start again from Curing Chamber.', 502);
      linked++;
    }
    if (!linked) return respond('No device returned both temperature and humidity. Check your probe in eWeLink and try again.', 422);
    const destination = session.return_to_charcuterie_hub ? '/ewelink-return.html?app=hub#'
      : session.return_to_android ? '/ewelink-return.html#' : '/#ewelink-connected=';
    return new Response(null, { status: 303, headers: { ...headers, Location: appOrigin + destination + state } });
  } catch {
    return respond('The eWeLink request could not finish. Return to Curing Chamber and try again.', 502);
  }
});
