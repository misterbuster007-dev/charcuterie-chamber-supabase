const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const root = path.resolve(__dirname, '../www');
const sdkUrl = 'https://esm.sh/@supabase/supabase-js@2';

// Keep the app's actual HTML, styles and module loading order. Stub only Auth.
async function serve(request, response) {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/auth-fixture.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript' });
    response.end(`export function createClient() {
      return { auth: {
        getSession: async () => ({ data: { session: null } }),
        onAuthStateChange: () => ({}),
        setSession: async () => ({ data: { session: {} } }),
        updateUser: async ({ password }) => {
          window.savedFixturePassword = password;
          return {};
        },
        signOut: async () => ({})
      } };
    }`);
    return;
  }
  const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(root + path.sep)) {
    response.writeHead(404).end();
    return;
  }
  const extension = path.extname(file);
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png' };
  try {
    let body = await fs.readFile(file);
    if (extension === '.html') {
      const imports = JSON.stringify({ imports: { [sdkUrl]: '/auth-fixture.js' } });
      body = body.toString().replace('<head>', '<head><script type="importmap">' + imports + '</script>');
    }
    response.writeHead(200, { 'Content-Type': types[extension] || 'application/octet-stream' });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
}

async function run({ send, evaluate, base }) {
  async function check(expression, label) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(expression).catch(() => false)) return;
      await delay(100);
    }
    assert.fail(label);
  }
  const go = route => send('Page.navigate', { url: base + route });
  for (const width of [320, 390]) {
    const fits = `document.documentElement.scrollWidth <= ${width}`;
    await send('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: true });
    await go('/?test=' + width);
    await check(`location.search === '?test=${width}' && window.onboarding && !document.querySelector('#auth-screen').classList.contains('hidden') && (${fits})`, 'Sign-in screen starts and fits');

    await go('/#type=signup&access_token=fixture');
    const confirmed = `location.pathname === '/email-confirmed.html' && !location.hash && document.querySelector('h1')?.textContent === 'Email confirmed' && !window.onboarding && (${fits})`;
    await check(confirmed, 'Signup fallback reaches confirmation without starting the app');
    await go('/email-confirmed.html?direct=1#type=signup&access_token=fixture');
    await check(confirmed + " && !location.search && performance.getEntriesByType('navigation')[0]?.name.includes('?direct=1')", 'Direct signup confirmation clears the URL and fits');

    await go('/reset-password.html#type=recovery&access_token=fixture&refresh_token=fixture');
    await check(`location.pathname === '/reset-password.html' && !location.hash && document.querySelector('#reset-password-form')?.classList.contains('stack-gap') && !document.querySelector('#reset-password-form').classList.contains('hidden') && (${fits})`, 'Reset form opens and fits');
    await evaluate(`(() => {
      const form = document.querySelector('#reset-password-form');
      form.elements.password.value = form.elements.confirmPassword.value = 'fixture-password';
      form.requestSubmit();
    })()`);
    await check("window.savedFixturePassword === 'fixture-password' && document.querySelector('#reset-password-status').textContent.startsWith('Password saved.')", 'Reset submits and shows completion');
    console.log(`Release smoke passed at ${width}px`);
  }
}

module.exports = { serve, run };
