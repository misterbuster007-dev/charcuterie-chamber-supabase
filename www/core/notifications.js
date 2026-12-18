import { computeCutMetrics, computeFermentationInfo, computeFridgeScheduleInfo, formatOffsetIsoDate, suggestedWeighInDate } from './curingMath.js?v=inspector-followup';
import { supabase } from './supabaseClient.js';

const rangePattern = /^\s*([-+]?\d+(?:[.,]\d+)?)\s*(?:°\s*[CF]|%)?\s*(?:[–—-]|to)\s*([-+]?\d+(?:[.,]\d+)?)\s*(°\s*[CF]|%\s*(?:RH)?)?\s*$/i;

function rangeOf(raw, kind) {
  const match = String(raw || '').match(rangePattern);
  if (!match) return null;
  const values = match.slice(1, 3).map(value => Number(value.replace(',', '.')));
  const normalized = kind === 'temperature' && /F/i.test(match[3] || '')
    ? values.map(value => (value - 32) * 5 / 9)
    : values;
  return normalized[0] <= normalized[1] ? normalized : null;
}

export function collectNotifications({ cuts, chambers, getReadings, now = new Date() }) {
  const today = formatOffsetIsoDate(0, now);
  const alerts = [];
  for (const cut of cuts) {
    if (cut.status !== 'active') continue;
    if (cut.zone === 'fridge') {
      const { daysRemaining, countdownLabel } = computeFridgeScheduleInfo(cut, today);
      if (daysRemaining !== null && daysRemaining <= 0) {
        alerts.push({ id: `fridge-${cut.id}-${cut.ready_date}`, kind: 'cuts', title: cut.name,
          detail: cut.sheet_status === 'Mid-Cure EQ' ? 'Mid-cure EQ · Return to Curing' : `EQ Fridge · ${countdownLabel}`, zone: cut.zone, cutId: cut.id });
      }
    } else if (cut.zone === 'fermentation') {
      const timing = computeFermentationInfo(cut, now.getTime());
      if (timing?.remainingHours === 0) {
        alerts.push({ id: `ferment-${cut.id}-${timing.startedText}-${timing.targetHours}`, kind: 'fermentation',
          title: cut.name, detail: `Fermentation · ${timing.targetHours}h timer reached`, zone: cut.zone, cutId: cut.id });
      }
    } else if (cut.zone === 'curing') {
      const metrics = computeCutMetrics(cut, cut.logs);
      const weighIn = suggestedWeighInDate(cut, metrics);
      if (weighIn && weighIn <= today) {
        alerts.push({ id: `weigh-in-${cut.id}-${weighIn}`, kind: 'cuts', title: cut.name,
          detail: weighIn === today ? 'Weigh-in due today' : 'Weigh-in overdue', zone: cut.zone, cutId: cut.id });
      }
      if (metrics.lossMin > 0 && metrics.lossPct >= metrics.lossMin) {
        const over = metrics.lossMax > 0 && metrics.lossPct > metrics.lossMax;
        alerts.push({ id: `curing-${cut.id}-${cut.start_date}-${over ? 'over' : 'target'}`, kind: 'cuts',
          title: cut.name, detail: `Curing Chamber · ${metrics.lossPct.toFixed(1)}% loss · ${over ? 'Above target' : 'Target reached'}`,
          zone: cut.zone, cutId: cut.id });
      }
    }
  }
  for (const chamber of chambers) {
    const reading = getReadings(chamber.zone_key);
    if (!reading) continue;
    for (const [kind, field, unit] of [['temperature', 'temp_range', ' °C'], ['humidity', 'humidity_range', '% RH']]) {
      const range = rangeOf(chamber[field], kind);
      const value = reading[kind]?.value;
      if (!range || !Number.isFinite(value) || reading.isStale(kind) || (value >= range[0] && value <= range[1])) continue;
      const direction = value < range[0] ? 'below' : 'above';
      alerts.push({ id: `sensor-${chamber.zone_key}-${kind}-${direction}-${today}`, kind: 'sensors',
        title: chamber.name, detail: `${value}${unit} · ${direction} ${kind} range (${chamber[field]})`,
        zone: chamber.zone_key });
    }
  }
  return alerts;
}

export function bindNotifications({ getWorkspace, openAlert }) {
  const status = document.getElementById('notification-status');
  const dialog = document.getElementById('notifications');
  const list = document.getElementById('notification-list');
  const clear = document.getElementById('notification-clear');
  const badge = document.getElementById('notification-badge');
  const todayButton = document.getElementById('btn-today');
  const todayPage = document.getElementById('today-page');
  const todayList = document.getElementById('today-list');
  const todayClose = document.getElementById('btn-today-close');
  const account = document.getElementById('btn-account');
  const controls = [...dialog.querySelectorAll('[data-alert-kind]')];
  const defaults = { cuts: true, fermentation: true, sensors: true };
  let userId = null;
  let preferences = { ...defaults };
  let seen = new Set();
  let dismissed = new Set();
  let timer;
  let rendered = '';
  let workspaceReady = false;
  let loadingSettings = false;

  function remember() {
    try {
      localStorage.setItem(`curing-chamber.alerts.${userId}`, JSON.stringify({
        preferences, seen: [...seen].slice(-250), dismissed: [...dismissed],
      }));
    } catch { /* Alerts remain available in this session. */ }
  }

  function currentAlerts() {
    return userId && workspaceReady
      ? collectNotifications(getWorkspace()).filter(alert => preferences[alert.kind] && !dismissed.has(alert.id))
      : [];
  }

  if (clear) clear.addEventListener('click', () => {
    for (const alert of currentAlerts()) dismissed.add(alert.id);
    remember();
    refresh();
  });

  function refresh() {

    const alerts = currentAlerts();
    if (clear) clear.disabled = !alerts.length;
    if (dialog.open) {
      const unread = alerts.filter(alert => !seen.has(alert.id));
      if (unread.length) {
        for (const alert of unread) seen.add(alert.id);
        remember();
      }
      const signature = JSON.stringify(alerts);
      if (list && signature !== rendered) {
        rendered = signature;
        list.replaceChildren();
        if (!alerts.length) {
          const empty = document.createElement('p');
          empty.className = 'sheet-meta';
          empty.textContent = 'No active notifications.';
          list.append(empty);
        }
        for (const alert of alerts) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'btn-secondary notification-item';
          const title = document.createElement('strong');
          const detail = document.createElement('span');
          title.textContent = alert.title;
          detail.textContent = alert.detail;
          button.append(title, detail);
          button.addEventListener('click', () => {
            dialog.close();
            openAlert(alert);
          });
          list.append(button);
        }
      }
    }
    const unreadCount = alerts.filter(alert => !seen.has(alert.id)).length;
    if (badge) {
      badge.hidden = !unreadCount;
      badge.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
    }
    account.setAttribute('aria-label', unreadCount
      ? `Account and settings, ${unreadCount} unread notifications`
      : 'Account and settings');
  }

  for (const input of controls) {
    input.addEventListener('change', () => {
      preferences[input.dataset.alertKind] = input.checked;
      remember();
      refresh();
    });
  }
  function openToday() {
    const alerts = currentAlerts();
    todayList.replaceChildren();
    if (!alerts.length) {
      const empty = document.createElement('p');
      empty.className = 'sheet-meta';
      empty.textContent = 'Nothing due today.';
      todayList.append(empty);
    } else {
      const groups = new Map();
      for (const alert of alerts) {
        const key = alert.zone || 'other';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(alert);
      }
      for (const [zone, items] of groups) {
        const heading = document.createElement('h3');
        heading.className = 'modal-title';
        heading.style.fontSize = '1rem';
        heading.textContent = zone;
        todayList.append(heading);
        for (const alert of items) {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'btn-secondary notification-item';
          const title = document.createElement('strong');
          const detail = document.createElement('span');
          title.textContent = alert.title;
          detail.textContent = alert.detail;
          card.append(title, detail);
          card.addEventListener('click', () => {
            todayPage.classList.add('hidden');
            openAlert(alert);
          });
          todayList.append(card);
        }
      }
    }
    todayPage.classList.remove('hidden');
  }
  if (todayButton) todayButton.addEventListener('click', openToday);
  if (todayClose) todayClose.addEventListener('click', () => todayPage.classList.add('hidden'));
  if (todayPage) todayPage.classList.add('hidden');

  async function loadSettings() {
      if (!userId) return;
      loadingSettings = true;
      try {
      const { data } = await supabase.from('notification_settings').select('*').eq('user_id', userId).maybeSingle();
      const s = data || { push_enabled: true, email_enabled: false, email: '', eq_enabled: true, eq_time: '09:00',
        fermentation_enabled: true, weighin_enabled: true, weighin_time: '09:00', curing_target_enabled: true, curing_target_time: '09:00' };
      const eqEnabled = document.getElementById('notification-eq-enabled');
      const eqTime = document.getElementById('notification-eq-time');
      const fermEnabled = document.getElementById('notification-fermentation-enabled');
      const weighEnabled = document.getElementById('notification-weighin-enabled');
      const weighTime = document.getElementById('notification-weighin-time');
      const curingEnabled = document.getElementById('notification-curing-enabled');
      const curingTime = document.getElementById('notification-curing-time');
      if (eqEnabled) eqEnabled.checked = s.eq_enabled;
      if (eqTime) eqTime.value = (s.eq_time || '09:00').slice(0,5);
      if (fermEnabled) fermEnabled.checked = s.fermentation_enabled;
      if (weighEnabled) weighEnabled.checked = s.weighin_enabled;
      if (weighTime) weighTime.value = (s.weighin_time || '09:00').slice(0,5);
      if (curingEnabled) curingEnabled.checked = s.curing_target_enabled;
      if (curingTime) curingTime.value = (s.curing_target_time || '09:00').slice(0,5);
      toggleTimeRows();
      } finally {
        loadingSettings = false;
      }
    }
    async function saveSettings() {
      if (!userId || loadingSettings) return;
      const eqTimeInput = document.getElementById('notification-eq-time');
      const weighTimeInput = document.getElementById('notification-weighin-time');
      const curingTimeInput = document.getElementById('notification-curing-time');
      if (eqTimeInput && !eqTimeInput.value) eqTimeInput.value = '09:00';
      if (weighTimeInput && !weighTimeInput.value) weighTimeInput.value = '09:00';
      if (curingTimeInput && !curingTimeInput.value) curingTimeInput.value = '09:00';
      if (status) status.textContent = '';
      try {
        const payload = {
          user_id: userId,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          push_enabled: true,
          email_enabled: false,
          eq_enabled: document.getElementById('notification-eq-enabled')?.checked ?? true,
          eq_time: (document.getElementById('notification-eq-time')?.value || '09:00'),
          fermentation_enabled: document.getElementById('notification-fermentation-enabled')?.checked ?? true,
          weighin_enabled: document.getElementById('notification-weighin-enabled')?.checked ?? true,
          weighin_time: document.getElementById('notification-weighin-time')?.value || '09:00',
          curing_target_enabled: document.getElementById('notification-curing-enabled')?.checked ?? true,
          curing_target_time: (document.getElementById('notification-curing-time')?.value || '09:00'),
        };
        let { error } = await supabase.from('notification_settings').upsert(payload, { onConflict: 'user_id' });
        if (error && /curing_target_time/i.test(error.message || '')) {
          const fallback = { ...payload };
          delete fallback.curing_target_time;
          ({ error } = await supabase.from('notification_settings').upsert(fallback, { onConflict: 'user_id' }));
        }
        if (error) throw error;
      } catch (error) {
        if (status) status.textContent = error.message || 'Could not save.';
      }
    }

    function toggleTimeRows() {
      const eqEnabled = document.getElementById('notification-eq-enabled');
      const eqRow = document.getElementById('notification-eq-time-row');
      const weighEnabled = document.getElementById('notification-weighin-enabled');
      const weighRow = document.getElementById('notification-weighin-time-row');
      const curingEnabled = document.getElementById('notification-curing-enabled');
      const curingRow = document.getElementById('notification-curing-time-row');
      if (eqRow) eqRow.style.display = eqEnabled?.checked ? '' : 'none';
      if (weighRow) weighRow.style.display = weighEnabled?.checked ? '' : 'none';
      if (curingRow) curingRow.style.display = curingEnabled?.checked ? '' : 'none';
    }
    document.getElementById('notification-eq-enabled')?.addEventListener('change', toggleTimeRows);
    document.getElementById('notification-weighin-enabled')?.addEventListener('change', toggleTimeRows);
    document.getElementById('notification-curing-enabled')?.addEventListener('change', toggleTimeRows);
    // Auto-save on change/blur instead of a Save button.
    const autoSaveIds = ['notification-eq-enabled',
      'notification-fermentation-enabled', 'notification-weighin-enabled', 'notification-curing-enabled'];
    for (const id of autoSaveIds) {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', saveSettings);
    }
    for (const id of ['notification-eq-time', 'notification-weighin-time', 'notification-curing-time']) {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('blur', saveSettings);
        el.addEventListener('change', saveSettings);
      }
    }

  return {
    dialog,
    async open() {
      rendered = '';
      for (const input of controls) input.checked = preferences[input.dataset.alertKind];
      if (!dialog.open) dialog.showModal();
      refresh();
      await loadSettings();
      saveSettings();
    },
    refresh,
    workspaceLoaded() { workspaceReady = true; },
    setUser(id) {
      if (id === userId) return;
      userId = id;
      workspaceReady = false;
      clearInterval(timer);
      preferences = { ...defaults };
      seen = new Set();
      dismissed = new Set();
      if (id) {
        try {
          const saved = JSON.parse(localStorage.getItem(`curing-chamber.alerts.${id}`) || 'null');
          if (saved) {
            preferences = { ...defaults, ...saved.preferences };
            seen = new Set(saved.seen || []);
            dismissed = new Set(saved.dismissed || []);
          }
        } catch { /* Start with the defaults for this device. */ }
        timer = setInterval(refresh, 30000);
      } else {
        dialog.close();
      }
      refresh();
    },
  };
}
