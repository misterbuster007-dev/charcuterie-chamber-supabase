import { createClient } from 'npm:@supabase/supabase-js@2';

const appOrigin = 'https://charcuterie-chamber-supabase.onrender.com';
const projectUrl = Deno.env.get('SUPABASE_URL')!;
const redirectUrl = `${projectUrl}/functions/v1/ewelink-oauth`;
const regions = {
  eu: 'https://eu-apia.coolkit.cc',
  us: 'https://us-apia.coolkit.cc',
  as: 'https://as-apia.coolkit.cc',
  cn: 'https://cn-apia.coolkit.cn',
} as const;
const headers = {
  'Access-Control-Allow-Origin': appOrigin,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
};
const encoder = new TextEncoder();
const nonce = () => crypto.randomUUID().replaceAll('-', '').slice(0, 8);

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers });
  const respond = (message: string, status = 200) => new Response(message, { status, headers });
  const appId = Deno.env.get('EWELINK_APP_ID');
  const secret = Deno.env.get('EWELINK_APP_SECRET');
  if (!appId || !secret) return respond('eWeLink configuration is incomplete.', 503);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const sign = async (value: string) => btoa(String.fromCharCode(...new Uint8Array(
    await crypto.subtle.sign('HMAC', key, encoder.encode(value)),
  )));
  try {
    if (request.method === 'POST') {
      const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
      if (!token) return respond('Sign in to Curing Chamber first.', 401);
      const publicKey = Deno.env.get('SUPABASE_ANON_KEY')!;
      const { data: { user }, error } = await createClient(projectUrl, publicKey).auth.getUser(token);
      if (error || !user) return respond('Sign in to Curing Chamber first.', 401);
      const stateBody = `${Date.now()}.${crypto.randomUUID()}`;
      const signature = (await sign(`state:${stateBody}`)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
      const seq = String(Date.now());
      const url = new URL('https://c2ccdn.coolkit.cc/oauth/index.html');
      url.search = new URLSearchParams({
        clientId: appId, seq, authorization: await sign(`${appId}_${seq}`),
        redirectUrl, state: `${stateBody}.${signature}`, nonce: nonce(),
        grantType: 'authorization_code', showQRCode: 'false',
      }).toString();
      return Response.json({ url: url.href }, { headers });
    }

    if (request.method !== 'GET') return respond('Method not allowed.', 405);
    const query = new URL(request.url).searchParams;
    const state = query.get('state')?.match(/^(\d{13})\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/);
    const code = query.get('code');
    const region = query.get('region') as keyof typeof regions;
    if (!state || !code || !Object.hasOwn(regions, region)) return respond('Start the test from Curing Chamber.', 400);
    const age = Date.now() - Number(state[1]);
    const signature = Uint8Array.from(atob(state[3].replaceAll('-', '+').replaceAll('_', '/') + '='), ch => ch.charCodeAt(0));
    if (age < 0 || age > 600000 || !await crypto.subtle.verify('HMAC', key, signature, encoder.encode(`state:${state[1]}.${state[2]}`))) {
      return respond('This test link expired or is invalid. Start again from Curing Chamber.', 400);
    }

    const body = JSON.stringify({ code, redirectUrl, grantType: 'authorization_code' });
    const tokenResponse = await fetch(new URL('/v2/user/oauth/token', regions[region]), {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', 'X-CK-Appid': appId, 'X-CK-Nonce': nonce(), Authorization: `Sign ${await sign(body)}` },
    });
    const tokenResult = await tokenResponse.json();
    const accessToken = tokenResult.data?.accessToken;
    if (!tokenResponse.ok || tokenResult.error !== 0 || !accessToken) {
      return respond(`eWeLink authorization failed (HTTP ${tokenResponse.status}, code ${Number(tokenResult.error) || 'unknown'}).`, 502);
    }
    const deviceResponse = await fetch(new URL('/v2/device/thing', regions[region]), {
      redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'X-CK-Appid': appId, 'X-CK-Nonce': nonce(), Authorization: `Bearer ${accessToken}` },
    });
    const devices = await deviceResponse.json();
    if (!deviceResponse.ok || devices.error !== 0 || !Array.isArray(devices.data?.thingList)) {
      return respond(`eWeLink sign-in worked, but device discovery failed (HTTP ${deviceResponse.status}, code ${Number(devices.error) || 'unknown'}).`, 502);
    }
    const readings = devices.data.thingList.flatMap((item: {
      itemData?: { name?: string; params?: { currentTemperature?: string | number; currentHumidity?: string | number } };
    }) => {
      const device = item.itemData;
      const { currentTemperature, currentHumidity } = device?.params ?? {};
      if (currentTemperature == null && currentHumidity == null) return [];
      return [`${device?.name || 'Device'}: temperature ${currentTemperature ?? 'unavailable'}, humidity ${currentHumidity ?? 'unavailable'}`];
    });
    return respond([
      `eWeLink sign-in succeeded. ${devices.data.thingList.length} devices found.`,
      ...(readings.length ? readings : ['The device list did not include probe readings.']),
      'This test did not save your eWeLink tokens or change your chamber settings.',
    ].join('\n'));
  } catch {
    return respond('The eWeLink test could not finish. Return to Curing Chamber and try again.', 502);
  }
});
