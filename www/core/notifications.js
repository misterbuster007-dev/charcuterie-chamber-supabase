import { computeCutMetrics, computeFermentationInfo, computeFridgeScheduleInfo, formatOffsetIsoDate, suggestedWeighInDate } from './curingMath.js?v=inspector-followup';
import { bindPhoneReminders } from './phoneReminders.js?v=inspector-chart';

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
  const phoneReminders = bindPhoneReminders({ getWorkspace, openAlert });
  const dialog = document.getElementById('notifications');
  const list = document.getElementById('notification-list');
  const clear = document.getElementById('notification-clear');
  const badge = document.getElementById('notification-badge');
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

  clear.addEventListener('click', () => {
    for (const alert of currentAlerts()) dismissed.add(alert.id);
    remember();
    refresh();
  });

  function refresh() {
    if (workspaceReady || !userId) phoneReminders.sync(userId, preferences);
    const alerts = currentAlerts();
    clear.disabled = !alerts.length;
    if (dialog.open) {
      const unread = alerts.filter(alert => !seen.has(alert.id));
      if (unread.length) {
        for (const alert of unread) seen.add(alert.id);
        remember();
      }
      const signature = JSON.stringify(alerts);
      if (signature !== rendered) {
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
    badge.hidden = !unreadCount;
    badge.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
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
  return {
    dialog,
    open() {
      rendered = '';
      for (const input of controls) input.checked = preferences[input.dataset.alertKind];
      dialog.showModal();
      refresh();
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
