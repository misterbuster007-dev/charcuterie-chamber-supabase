import { createClient } from 'npm:@supabase/supabase-js@2';

const projectUrl = Deno.env.get('SUPABASE_URL') || '';
const secretKeysRaw = Deno.env.get('SUPABASE_SECRET_KEYS');
let serviceKey = Deno.env.get('LEGACY_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
if (secretKeysRaw && !serviceKey.startsWith('eyJ')) {
  try {
    const parsed = JSON.parse(secretKeysRaw);
    if (Array.isArray(parsed) && parsed.length && typeof parsed[0] === 'string') serviceKey = parsed[0];
    else if (parsed && typeof parsed === 'object') {
      const vals = Object.values(parsed).filter(v => typeof v === 'string');
      if (vals.length) serviceKey = vals[0] as string;
    }
  } catch (_) {}
}
const cronSecret = Deno.env.get('ALERT_CRON_SECRET') || '';
const saRaw = Deno.env.get('FCM_SERVICE_ACCOUNT');
let sa: any = null;
try { sa = saRaw ? JSON.parse(saRaw) : null; } catch (_) { sa = null; }

const encoder = new TextEncoder();

function base64Url(input: ArrayBuffer | string) {
  const bytes = typeof input === 'string' ? encoder.encode(input) : new Uint8Array(input);
  let str = '';
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToArrayBuffer(pem: string) {
  const b64 = pem.replace(/-----BEGIN [A-Z ]+-----/, '').replace(/-----END [A-Z ]+-----/, '').replace(/\s/g, '');
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  return bytes.buffer;
}

async function getFcmAccessToken() {
  if (!sa) return null;
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = header + '.' + claim;
  const key = await crypto.subtle.importKey('pkcs8', pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsigned));
  const jwt = unsigned + '.' + base64Url(signature);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });
  const data = await res.json();
  return data.access_token as string | null;
}

function parseRange(raw: string | null, kind: 'temperature' | 'humidity') {
  if (!raw) return null;
  const m = String(raw).match(/([-+]?\d+(?:[.,]\d+)?)\s*(?:°\s*[CF]|%)?\s*(?:[–—-]|to)\s*([-+]?\d+(?:[.,]\d+)?)/i);
  if (!m) return null;
  const a = Number(m[1].replace(',', '.'));
  const b = Number(m[2].replace(',', '.'));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return a <= b ? [a, b] : [b, a];
}

function inRange(value: number, range: [number, number]) {
  return value >= range[0] && value <= range[1];
}

async function readAllPages(
  readPage: (first: number, last: number) => PromiseLike<{ data: any[] | null; error: unknown }>,
) {
  const rows: any[] = [];
  const pageSize = 500;
  for (let first = 0; ; first += pageSize) {
    const { data, error } = await readPage(first, first + pageSize - 1);
    if (error) throw error;
    if (!data) throw new Error('Missing alert input rows');
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (!projectUrl || !serviceKey || !cronSecret) {
    return new Response('not configured', { status: 503 });
  }
  const provided = request.headers.get('x-alert-cron-secret');
  if (provided !== cronSecret) {
    return new Response('unauthorized', { status: 401 });
  }

  const admin = createClient(projectUrl, serviceKey);
  const now = new Date();
  const nowMs = now.getTime();

  let inputs;
  try {
    inputs = await Promise.all([
      readAllPages((first, last) => admin.from('chambers').select('*').order('id').range(first, last)),
      readAllPages((first, last) => admin.from('notification_settings').select('*').order('user_id').range(first, last)),
      readAllPages((first, last) => admin.from('chamber_alert_settings').select('*').order('id').range(first, last)),
      readAllPages((first, last) => admin.from('push_tokens').select('*').order('id').range(first, last)),
      readAllPages((first, last) => admin.from('alert_episodes').select('*').eq('status', 'open').order('id').range(first, last)),
      readAllPages((first, last) => admin.from('chamber_sensor_assignments').select('*').is('ended_at', null).order('id').range(first, last)),
      readAllPages((first, last) => admin.from('home_assistant_sources').select('id,owner_id,sensors,published_at').order('id').range(first, last)),
      readAllPages((first, last) => admin.from('cuts').select('*').eq('status', 'active').order('id').range(first, last)),
    ]);
  } catch (error) {
    console.error('Required alert inputs could not be loaded', error);
    return new Response('Could not load alert inputs', { status: 503 });
  }
  const [chambers, notificationSettings, alertSettings, tokens, openEpisodes, assignments, sources, cuts] = inputs;

  const entitiesBySource = new Map<string, Set<string>>();
  for (const assignment of assignments) {
    const entities = entitiesBySource.get(assignment.source_id) ?? new Set<string>();
    if (assignment.temperature_id) entities.add(assignment.temperature_id);
    if (assignment.humidity_id) entities.add(assignment.humidity_id);
    if (entities.size) entitiesBySource.set(assignment.source_id, entities);
  }
  const historyBySource = new Map<string, Map<string, any[]>>();
  const since = new Date(nowMs - 6 * 3600 * 1000).toISOString();
  for (const [sourceId, entities] of entitiesBySource) {
    const historyByEntity = new Map<string, any[]>();
    historyBySource.set(sourceId, historyByEntity);
    let rows;
    try {
      rows = await readAllPages((first, last) => admin.from('chamber_sensor_history')
        .select('source_id,entity_id,bucket,measured_at,value')
        .eq('source_id', sourceId)
        .in('entity_id', [...entities])
        .gte('bucket', since)
        .order('bucket', { ascending: true })
        .order('entity_id', { ascending: true })
        .range(first, last));
    } catch (error) {
      console.error('Alert history query failed', error);
      return new Response('Could not load alert history', { status: 503 });
    }
    for (const row of rows) {
      const history = historyByEntity.get(row.entity_id) ?? [];
      history.push(row);
      historyByEntity.set(row.entity_id, history);
    }
  }

  const sourceById = new Map(sources.map((s: any) => [s.id, s]));

  function latestHistory(sourceId: string, entityId: string) {
    return historyFor(sourceId, entityId).at(-1) ?? null;
  }
  function historyFor(sourceId: string, entityId: string) {
    return historyBySource.get(sourceId)?.get(entityId) ?? [];
  }

  const fcmToken = await getFcmAccessToken();

  async function sendPush(userId: string, title: string, body: string, data: any = { type: 'chamber_alert' }) {
    if (!fcmToken || !sa) return;
    const userTokens = tokens.filter((t: any) => t.user_id === userId);
    const ns = notificationSettings.find((n: any) => n.user_id === userId);
    if (ns && ns.push_enabled === false) return;
    for (const t of userTokens) {
      try {
        const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${fcmToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: {
              token: t.token,
              notification: { title, body },
              data: data || { type: 'chamber_alert' },
            },
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          if (JSON.stringify(err).includes('UNREGISTERED') || JSON.stringify(err).includes('INVALID_ARGUMENT')) {
            await admin.from('push_tokens').delete().eq('token', t.token);
          }
        }
      } catch (_) { /* ignore */ }
    }
  }

  function getAlertSettings(userId: string, chamberId: string) {
    return alertSettings.find((a: any) => a.user_id === userId && a.chamber_id === chamberId) || {
      enabled: true,
      humidity_enabled: true, humidity_margin: 0, humidity_wait_minutes: 20,
      temperature_enabled: true, temperature_margin: 0, temperature_wait_minutes: 10,
      sensor_silent_enabled: true, sensor_silent_wait_minutes: 15,
      repeat_minutes: 60,
    };
  }

  function findOpenEpisode(userId: string, chamberId: string, kind: string) {
    return openEpisodes.find((e: any) => e.user_id === userId && e.chamber_id === chamberId && e.kind === kind);
  }

  for (const chamber of chambers) {
    const as = getAlertSettings(chamber.user_id, chamber.id);
    const assignment = assignments.find((a: any) => a.zone === chamber.zone_key && a.owner_id === chamber.user_id);

    const source = assignment ? sourceById.get(assignment.source_id) : null;

    // If alerts disabled, clear open episodes for this chamber
    if (!as.enabled) {
      const eps = openEpisodes.filter((e: any) => e.user_id === chamber.user_id && e.chamber_id === chamber.id);
      for (const ep of eps) {
        await admin.from('alert_episodes').update({ status: 'cleared', cleared_at: now.toISOString() }).eq('id', ep.id);
      }
      continue;
    }

    const publishedAt = source?.published_at ? Date.parse(source.published_at) : null;
    const tempEntity = assignment?.temperature_id;
    const humEntity = assignment?.humidity_id;

    const latestTemp = tempEntity && source ? latestHistory(source.id, tempEntity) : null;
    const latestHum = humEntity && source ? latestHistory(source.id, humEntity) : null;

    const tempValue = latestTemp ? Number(latestTemp.value) : null;
    const tempTime = latestTemp ? Date.parse(latestTemp.bucket || latestTemp.measured_at) : null;
    const humValue = latestHum ? Number(latestHum.value) : null;
    const humTime = latestHum ? Date.parse(latestHum.bucket || latestHum.measured_at) : null;

    const tempRange = parseRange(chamber.temp_range, 'temperature');
    const humRange = parseRange(chamber.humidity_range, 'humidity');

    // Humidity
    if (as.humidity_enabled && humRange && humEntity) {
      const low = humRange[0] - Number(as.humidity_margin || 0);
      const high = humRange[1] + Number(as.humidity_margin || 0);
      const range: [number, number] = [low, high];
      const kind = 'humidity';
      const ep = findOpenEpisode(chamber.user_id, chamber.id, kind);

      if (humValue !== null && Number.isFinite(humValue) && humTime) {
        const out = !inRange(humValue, range);
        if (out) {
          // last in-range reading time
          const hist = historyFor(source.id, humEntity);
          let lastInRange: number | null = null;
          for (const r of hist) {
            const v = Number(r.value);
            const t = Date.parse(r.bucket || r.measured_at);
            if (Number.isFinite(v) && inRange(v, range)) lastInRange = t;
          }
          const heldFor = lastInRange ? (nowMs - lastInRange) : (nowMs - (hist[0] ? Date.parse(hist[0].bucket || hist[0].measured_at) : nowMs));
          if (!ep && heldFor >= Number(as.humidity_wait_minutes) * 60000) {
            const { data: inserted } = await admin.from('alert_episodes').insert({
              user_id: chamber.user_id, chamber_id: chamber.id, kind,
              status: 'open', started_at: now.toISOString(),
              repeat_minutes: Number(as.repeat_minutes || 0),
              details: { value: humValue, range: [humRange[0], humRange[1]], margin: as.humidity_margin },
            }).select().single();
            if (inserted) openEpisodes.push(inserted);
            await sendPush(chamber.user_id, `${chamber.name} humidity`, `${humValue}% RH · outside ${humRange[0]}–${humRange[1]}% RH`);
            const idx = openEpisodes.findIndex((e: any) => e.id === inserted?.id);
            if (idx >= 0) openEpisodes[idx].last_notified_at = now.toISOString();
            await admin.from('alert_episodes').update({ last_notified_at: now.toISOString() }).eq('id', inserted?.id);
          }
        } else {
          // clear check: last 2 readings in range
          const hist = historyFor(source.id, humEntity);
          const last2 = hist.slice(-2);
          if (ep && last2.length >= 2 && last2.every((r: any) => inRange(Number(r.value), range))) {
            await admin.from('alert_episodes').update({ status: 'cleared', cleared_at: now.toISOString() }).eq('id', ep.id);
            const i = openEpisodes.indexOf(ep);
            if (i >= 0) openEpisodes.splice(i, 1);
          }
        }
      }

      // repeat
      const ep2 = findOpenEpisode(chamber.user_id, chamber.id, kind);
      if (ep2 && Number(ep2.repeat_minutes || 0) > 0 && ep2.last_notified_at) {
        const last = Date.parse(ep2.last_notified_at);
        if (nowMs - last >= Number(ep2.repeat_minutes) * 60000) {
          await sendPush(chamber.user_id, `${chamber.name} humidity`, `${humValue ?? '—'}% RH · still outside range`);
          await admin.from('alert_episodes').update({ last_notified_at: now.toISOString() }).eq('id', ep2.id);
          ep2.last_notified_at = now.toISOString();
        }
      }
    }

    // Temperature
    if (as.temperature_enabled && tempRange && tempEntity) {
      const low = tempRange[0] - Number(as.temperature_margin || 0);
      const high = tempRange[1] + Number(as.temperature_margin || 0);
      const range: [number, number] = [low, high];
      const kind = 'temperature';
      const ep = findOpenEpisode(chamber.user_id, chamber.id, kind);

      if (tempValue !== null && Number.isFinite(tempValue) && tempTime) {
        const out = !inRange(tempValue, range);
        if (out) {
          const hist = historyFor(source.id, tempEntity);
          let lastInRange: number | null = null;
          for (const r of hist) {
            const v = Number(r.value);
            const t = Date.parse(r.bucket || r.measured_at);
            if (Number.isFinite(v) && inRange(v, range)) lastInRange = t;
          }
          const heldFor = lastInRange ? (nowMs - lastInRange) : (nowMs - (hist[0] ? Date.parse(hist[0].bucket || hist[0].measured_at) : nowMs));
          if (!ep && heldFor >= Number(as.temperature_wait_minutes) * 60000) {
            const { data: inserted } = await admin.from('alert_episodes').insert({
              user_id: chamber.user_id, chamber_id: chamber.id, kind,
              status: 'open', started_at: now.toISOString(),
              repeat_minutes: Number(as.repeat_minutes || 0),
              details: { value: tempValue, range: [tempRange[0], tempRange[1]], margin: as.temperature_margin },
            }).select().single();
            if (inserted) openEpisodes.push(inserted);
            await sendPush(chamber.user_id, `${chamber.name} temperature`, `${tempValue}°C · outside ${tempRange[0]}–${tempRange[1]}°C`);
            if (inserted) {
              await admin.from('alert_episodes').update({ last_notified_at: now.toISOString() }).eq('id', inserted.id);
              const idx = openEpisodes.findIndex((e: any) => e.id === inserted.id);
              if (idx >= 0) openEpisodes[idx].last_notified_at = now.toISOString();
            }
          }
        } else {
          const hist = historyFor(source.id, tempEntity);
          const last2 = hist.slice(-2);
          if (ep && last2.length >= 2 && last2.every((r: any) => inRange(Number(r.value), range))) {
            await admin.from('alert_episodes').update({ status: 'cleared', cleared_at: now.toISOString() }).eq('id', ep.id);
            const i = openEpisodes.indexOf(ep);
            if (i >= 0) openEpisodes.splice(i, 1);
          }
        }
      }

      const ep2 = findOpenEpisode(chamber.user_id, chamber.id, kind);
      if (ep2 && Number(ep2.repeat_minutes || 0) > 0 && ep2.last_notified_at) {
        const last = Date.parse(ep2.last_notified_at);
        if (nowMs - last >= Number(ep2.repeat_minutes) * 60000) {
          await sendPush(chamber.user_id, `${chamber.name} temperature`, `${tempValue ?? '—'}°C · still outside range`);
          await admin.from('alert_episodes').update({ last_notified_at: now.toISOString() }).eq('id', ep2.id);
          ep2.last_notified_at = now.toISOString();
        }
      }
    }

    // Sensor silent
    if (as.sensor_silent_enabled && assignment && source) {
      const kind = 'sensor_silent';
      const ep = findOpenEpisode(chamber.user_id, chamber.id, kind);
      const lastReadingTime = Math.max(tempTime || 0, humTime || 0, publishedAt || 0);
      const silent = !lastReadingTime || (nowMs - lastReadingTime) >= Number(as.sensor_silent_wait_minutes) * 60000;
      if (silent) {
        if (!ep) {
          const { data: inserted } = await admin.from('alert_episodes').insert({
            user_id: chamber.user_id, chamber_id: chamber.id, kind,
            status: 'open', started_at: now.toISOString(),
            repeat_minutes: Number(as.repeat_minutes || 0),
            details: { lastReading: lastReadingTime ? new Date(lastReadingTime).toISOString() : null },
          }).select().single();
          if (inserted) openEpisodes.push(inserted);
          await sendPush(chamber.user_id, `${chamber.name} sensor`, 'No new sensor reading.');
          if (inserted) {
            await admin.from('alert_episodes').update({ last_notified_at: now.toISOString() }).eq('id', inserted.id);
            const idx = openEpisodes.findIndex((e: any) => e.id === inserted.id);
            if (idx >= 0) openEpisodes[idx].last_notified_at = now.toISOString();
          }
        }
      } else if (ep) {
        await admin.from('alert_episodes').update({ status: 'cleared', cleared_at: now.toISOString() }).eq('id', ep.id);
        const i = openEpisodes.indexOf(ep);
        if (i >= 0) openEpisodes.splice(i, 1);
      }

      const ep2 = findOpenEpisode(chamber.user_id, chamber.id, kind);
      if (ep2 && Number(ep2.repeat_minutes || 0) > 0 && ep2.last_notified_at) {
        const last = Date.parse(ep2.last_notified_at);
        if (nowMs - last >= Number(ep2.repeat_minutes) * 60000) {
          await sendPush(chamber.user_id, `${chamber.name} sensor`, 'Still no new sensor reading.');
          await admin.from('alert_episodes').update({ last_notified_at: now.toISOString() }).eq('id', ep2.id);
          ep2.last_notified_at = now.toISOString();
        }
      }
    }
  }

  // Cut and timer alerts (push only; Today page shows them in-app)
  const today = now.toISOString().slice(0, 10);
  const currentCutAlertIds = new Set<string>();
  function findOpenCutEpisode(userId: string, alertId: string) {
    return openEpisodes.find((e: any) => e.user_id === userId && e.chamber_id === null && e.kind === 'cuts' && e.details?.id === alertId);
  }
  for (const cut of cuts) {
    const ns = notificationSettings.find((n: any) => n.user_id === cut.user_id) || { push_enabled: true, eq_enabled: true, fermentation_enabled: true, weighin_enabled: true, curing_target_enabled: true, timezone: 'UTC' };
    const tz = ns.timezone || 'UTC';
    const todayLocal = now.toLocaleDateString('en-CA', { timeZone: tz });
    const nowTimeLocal = now.toLocaleTimeString('en-GB', { timeZone: tz, hour12: false }).slice(0, 5);
    const alerts: { id: string; title: string; body: string }[] = [];
    if (cut.zone === 'fridge' && ns.eq_enabled) {
      if (cut.ready_date && String(cut.ready_date) <= todayLocal) {
        const eqTime = String(ns.eq_time || '09:00').slice(0, 5);
        if (nowTimeLocal >= eqTime) {
          const id = `fridge-${cut.id}-${cut.ready_date}`;
          alerts.push({ id, title: cut.name, body: cut.sheet_status === 'Mid-Cure EQ' ? 'Mid-cure EQ · Return to Curing' : 'EQ Fridge · ready' });
        }
      }
    } else if (cut.zone === 'fermentation' && ns.fermentation_enabled) {
      const started = cut.last_fermentation_started_at || cut.fermentation_started_at;
      const hours = Number(cut.fermentation_target_hours) || 48;
      if (started) {
        const end = new Date(started).getTime() + hours * 3600000;
        if (nowMs >= end) {
          const id = `ferment-${cut.id}-${started}-${hours}`;
          alerts.push({ id, title: cut.name, body: `Fermentation · ${hours}h timer reached` });
        }
      }
    } else if (cut.zone === 'curing') {
      if (ns.weighin_enabled && cut.next_weigh_in_date && String(cut.next_weigh_in_date) <= todayLocal) {
        const weighTime = String(ns.weighin_time || '09:00').slice(0, 5);
        if (nowTimeLocal >= weighTime) {
          const id = `weigh-in-${cut.id}-${cut.next_weigh_in_date}`;
          alerts.push({ id, title: cut.name, body: 'Weigh-in due' });
        }
      }
      if (ns.curing_target_enabled && cut.start_weight_g && cut.current_weight_g && cut.target_min_pct) {
        const lossPct = (Number(cut.start_weight_g) - Number(cut.current_weight_g)) / Number(cut.start_weight_g) * 100;
        if (lossPct >= Number(cut.target_min_pct)) {
          const over = cut.target_max_pct && lossPct > Number(cut.target_max_pct);
          const id = `curing-${cut.id}-${cut.start_date}-${over ? 'over' : 'target'}`;
          alerts.push({ id, title: cut.name, body: `Curing · ${lossPct.toFixed(1)}% loss · ${over ? 'Above target' : 'Target reached'}` });
        }
      }
    }
    // Daily re-send: clear episodes from previous days so they fire again.
    for (const ep of [...openEpisodes]) {
      if (ep.kind === 'cuts' && ep.chamber_id === null && ep.user_id === cut.user_id) {
        const epDay = new Date(ep.started_at).toLocaleDateString('en-CA', { timeZone: tz });
        if (epDay < todayLocal) {
          await admin.from('alert_episodes').update({ status: 'cleared', cleared_at: now.toISOString() }).eq('id', ep.id);
          const i = openEpisodes.indexOf(ep);
          if (i >= 0) openEpisodes.splice(i, 1);
        }
      }
    }
    for (const a of alerts) {
      currentCutAlertIds.add(`${cut.user_id}:${a.id}`);
      const ep = findOpenCutEpisode(cut.user_id, a.id);
      if (!ep) {
        const { data: inserted } = await admin.from('alert_episodes').insert({
          user_id: cut.user_id, chamber_id: null, kind: 'cuts',
          status: 'open', started_at: now.toISOString(),
          repeat_minutes: 0,
          details: { id: a.id, title: a.title, body: a.body },
        }).select().single();
        if (inserted) openEpisodes.push(inserted);
        await sendPush(cut.user_id, a.title, a.body, { type: 'cut_alert', cutId: cut.id });
        if (inserted) {
          await admin.from('alert_episodes').update({ last_notified_at: now.toISOString() }).eq('id', inserted.id);
          const idx = openEpisodes.findIndex((e: any) => e.id === inserted.id);
          if (idx >= 0) openEpisodes[idx].last_notified_at = now.toISOString();
        }
      }
    }
  }
  // Clear stale cut episodes
  const staleCutEps = openEpisodes.filter((e: any) => e.kind === 'cuts' && e.chamber_id === null);
  for (const ep of staleCutEps) {
    if (!currentCutAlertIds.has(`${ep.user_id}:${ep.details?.id}`)) {
      await admin.from('alert_episodes').update({ status: 'cleared', cleared_at: now.toISOString() }).eq('id', ep.id);
      const i = openEpisodes.indexOf(ep);
      if (i >= 0) openEpisodes.splice(i, 1);
    }
  }

  return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
});
