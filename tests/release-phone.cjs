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

    await evaluate(`(async () => {
      const { createCutInspector } = await import('/core/cutInspector.js');
      const { createWorkshop } = await import('/core/workshop.js');
      const { SCALE_SVG } = await import('/core/batchView.js');
      const cut = {
        id: 'test-cut', name: 'Pork tenderloin', batch_id: 'test-batch', batch_name: 'Pork tenderloin',
        status: 'active', zone: 'curing', start_date: '2026-01-01', chamber_start_date: '2026-01-01',
        start_weight_g: 400, current_weight_g: 330, next_weigh_in_date: '2026-01-08',
        logs: [{ logged_date: '2026-01-01', weight_g: 400 }, { logged_date: '2026-01-07', weight_g: 330 }],
      };
      const state = { activeTab: 'workshop', selectedCutId: cut.id, cuts: [cut] };
      const look = { computeVisualDimensions: () => ({}), renderCutArtwork: () => '', escapeCardName: String };
      createWorkshop({ state, ...look, SCALE_SVG }).renderWorkshop();
      const workshopIcon = document.querySelector('.workshop-featured .action svg');
      if (!workshopIcon || workshopIcon.outerHTML !== document.querySelector('#sheet-next-weigh-in svg')?.outerHTML) {
        throw new Error('Workshop and inspector weigh-in icons differ');
      }
      document.querySelector('#auth-screen').classList.add('hidden');
      document.querySelector('#app-shell').classList.remove('hidden');
      createCutInspector({ state, removeCompletedAccordionFromSheet: () => {} }).renderInspectorSheet();
    })()`);
    for (const theme of ['dark', 'light']) {
      await evaluate(`document.documentElement.dataset.theme = '${theme}'`);
      await check(`document.querySelector('.workshop-featured .workshop-overdue') && !document.querySelector('.workshop-featured .metrics') && (${fits})`, 'Workshop shows overdue batch without a single-piece weight');
      await evaluate("document.querySelector('#inspector-sheet').classList.remove('hidden')");
      await check(`document.querySelector('#sheet-metrics-box').textContent.includes('Estimated finish') &&
        document.querySelectorAll('.cut-chart-scrubber > span').length === 2 &&
        document.querySelector('#btn-sheet-open-batch').textContent.trim() === 'View batch' &&
        !document.querySelector('#sheet-next-weigh-in').hidden &&
        document.querySelector('.sheet-body').scrollWidth <= document.querySelector('.sheet-body').clientWidth + 1`, 'Curing inspector shows estimate, replay dates, and labeled actions without overflow');
      await evaluate("document.querySelector('#inspector-sheet').classList.add('hidden')");
    }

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
