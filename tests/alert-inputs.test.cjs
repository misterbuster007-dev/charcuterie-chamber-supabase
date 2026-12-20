const { readFileSync } = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const source = readFileSync('supabase/functions/evaluate-chamber-alerts/index.ts', 'utf8');
const code = stripTypeScriptTypes(source.replace(/^import .*;\r?\n/, ''));
const now = '2026-12-19T13:00:00.000Z';

async function evaluate(tables, failOnPage, env = {}) {
  const writes = [];
  const pages = [];
  let handler;
  const settings = { SUPABASE_URL: 'https://fixture.test', SUPABASE_SERVICE_ROLE_KEY: 'test', ALERT_CRON_SECRET: 'test', ...env };
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return Date.parse(now); }
  }
  const admin = {
    from(table) {
      let rows = [...(tables[table] || [])];
      return {
        select() { return this; },
        eq(key, value) { rows = rows.filter(row => row[key] === value); return this; },
        is(key, value) { return this.eq(key, value); },
        in(key, values) { rows = rows.filter(row => values.includes(row[key])); return this; },
        gte(key, value) { rows = rows.filter(row => row[key] >= value); return this; },
        order(key) { rows.sort((a, b) => String(a[key]).localeCompare(String(b[key]))); return this; },
        async range(first, last) {
          pages.push([table, first]);
          if (failOnPage?.[0] === table && failOnPage[1] === first) return { error: new Error('injected read failure') };
          return { data: structuredClone(rows.slice(first, last + 1)) };
        },
        insert(row) {
          writes.push({ insert: row });
          return { select: () => ({ single: async () => ({ data: { id: 'new', ...row } }) }) };
        },
        update(row) {
          return { eq: async (_key, id) => { writes.push({ update: row, id }); return {}; } };
        },
      };
    },
  };
  const run = new Function('createClient', 'Deno', 'Date', 'console', code);
  run((url, key) => {
    assert.ok(url && key, 'required configuration must be checked before creating the client');
    return admin;
  }, { env: { get: key => settings[key] }, serve: fn => { handler = fn; } }, FixedDate, { error() {} });
  const status = (await handler(new Request('https://fixture.test', { headers: { 'x-alert-cron-secret': 'test' } }))).status;
  return { status, writes, pages };
}

test('a cut after page two keeps its existing alert and a due cut creates one episode', async () => {
  const cuts = Array.from({ length: 1002 }, (_, i) => ({
    id: String(i).padStart(4, '0'), user_id: 'u', status: 'active', zone: 'curing',
  }));
  cuts.at(-1).next_weigh_in_date = '2026-12-19';
  cuts.at(-2).next_weigh_in_date = '2026-12-19';
  const result = await evaluate({ cuts, alert_episodes: [{
    id: 'existing', user_id: 'u', chamber_id: null, kind: 'cuts', status: 'open',
    started_at: now, details: { id: 'weigh-in-1001-2026-12-19' },
  }] });
  assert.equal(result.status, 200);
  assert.deepEqual(result.pages.filter(([table]) => table === 'cuts').map(([, offset]) => offset), [0, 500, 1000]);
  assert.equal(result.writes[0].insert.details.id, 'weigh-in-1000-2026-12-19');
  assert.equal(result.writes.length, 2);
  assert.ok(result.writes.every(write => write.id !== 'existing'));
});

test('humidity still opens after its wait and clears after two in-range samples', async () => {
  const chamber = { id: 'c', user_id: 'u', zone_key: 'curing', humidity_range: '70–80' };
  const assignment = { id: 1, ended_at: null, owner_id: 'u', zone: 'curing', source_id: 's', humidity_id: 'rh' };
  const sample = (minute, value) => ({ source_id: 's', entity_id: 'rh', bucket: `2026-12-19T12:${minute}:00.000Z`, value });
  const data = { chambers: [chamber], chamber_sensor_assignments: [assignment], home_assistant_sources: [{ id: 's' }] };
  const opened = await evaluate({ ...data, chamber_sensor_history: [sample('32', 66), sample('59', 65)] });
  assert.equal(opened.status, 200);
  assert.equal(opened.writes[0].insert.kind, 'humidity');
  const cleared = await evaluate({
    ...data, alert_episodes: [{ ...opened.writes[0].insert, id: 'humidity', status: 'open' }],
    chamber_sensor_history: [sample('58', 72), sample('59', 73)],
  });
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.writes, [{ id: 'humidity', update: { status: 'cleared', cleared_at: now } }]);
});

test('failure on a later page stops before writes, and missing configuration returns 503', async () => {
  const cuts = Array.from({ length: 501 }, (_, id) => ({ id, status: 'active' }));
  const failed = await evaluate({ cuts }, ['cuts', 500]);
  assert.equal(failed.status, 503);
  assert.deepEqual(failed.writes, []);
  const unconfigured = await evaluate({}, null, { SUPABASE_URL: '' });
  assert.equal(unconfigured.status, 503);
  assert.deepEqual(unconfigured.pages, []);
});
