const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync('www/core/pushNotifications.js', 'utf8')
  .replace(/^import .*;\r?\n/, '').replace(/^export /gm, '');

test('sign-out waits for an in-flight registration and the next account owns the device token', async () => {
  const token = 'test-device-token';
  const storage = new Map();
  const rows = new Map();
  const listeners = new Map();
  let signedIn = 'first';
  let finishWrite;
  const plugin = {
    requestPermissions: async () => ({ receive: 'granted' }),
    addListener(event, callback) { listeners.set(event, callback); },
    register: async () => {},
  };
  const context = {
    console,
    localStorage: {
      getItem: key => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
    window: { Capacitor: {
      getPlatform: () => 'android',
      isPluginAvailable: () => true,
      Plugins: { PushNotifications: plugin },
    } },
    supabase: { from: () => ({
      async upsert(row) {
        assert.equal(row.user_id, signedIn);
        if (row.user_id === 'first') await new Promise(resolve => { finishWrite = resolve; });
        rows.set(row.token, row.user_id);
        return { error: null };
      },
      delete: () => ({
        async eq(column, value) {
          assert.equal(column, 'token');
          assert.equal(rows.get(value), signedIn);
          rows.delete(value);
          return { error: null };
        },
      }),
    }) },
  };
  const { registerPushToken, unregisterPushToken } = vm.runInNewContext(
    source + '\n({ registerPushToken, unregisterPushToken });', context
  );
  await registerPushToken(signedIn);
  const registration = listeners.get('registration');
  const saving = registration({ value: token });
  await Promise.resolve();
  assert.equal(typeof finishWrite, 'function');
  const removing = unregisterPushToken();
  assert.equal(registration({ value: token }), undefined);
  finishWrite();
  await saving;
  await removing;
  assert.equal(rows.has(token), false);
  assert.equal(storage.size, 0);

  signedIn = 'second';
  await registerPushToken(signedIn);
  await registration({ value: token });
  assert.equal(rows.get(token), 'second');
});
