import { getFermentationStart, parseIsoDateOnly } from './curingMath.js';

const channelId = 'cut-reminders';
const smallIcon = 'ic_cut_reminder';

export function cutReminderSchedules(cuts, preferences) {
  const reminders = [];
  for (const cut of cuts) {
    if (cut.status !== 'active') continue;
    let at;
    let body;
    if (cut.zone === 'fridge' && preferences.cuts) {
      const date = parseIsoDateOnly(cut.ready_date);
      at = date?.setHours(9, 0, 0, 0);
      body = cut.sheet_status === 'Mid-Cure EQ' ? 'Mid-cure EQ is due. Open the cut to return it to Curing.' : 'EQ Fridge target date. Check this cut.';
    } else if (cut.zone === 'fermentation' && preferences.fermentation) {
      const start = getFermentationStart(cut);
      const hours = Number(cut.fermentation_target_hours) || 48;
      at = start ? start.getTime() + hours * 3600000 : undefined;
      body = 'Fermentation timer ended. Check this cut.';
    }
    if (Number.isFinite(at)) reminders.push({ at, body, title: cut.name, zone: cut.zone, cutId: cut.id });
  }
  return reminders;
}

export function bindPhoneReminders({ getWorkspace, openAlert }) {
  const capacitor = window.Capacitor;
  const toggle = document.getElementById('phone-reminders-toggle');
  const status = document.getElementById('phone-reminders-status');
  if (capacitor?.getPlatform?.() !== 'android' || !capacitor.isPluginAvailable?.('LocalNotifications')) {
    return { sync() {} };
  }
  const plugin = capacitor.Plugins.LocalNotifications;
  document.getElementById('phone-reminders').hidden = false;
  let userId;
  let enabled = false;
  let preferences;
  let pendingTap;
  let desiredSignature;
  let queue = Promise.resolve();

  function reconcile() {
    const owner = userId;
    const desired = owner && enabled ? cutReminderSchedules(getWorkspace().cuts, preferences) : [];
    const signature = JSON.stringify([owner, desired]);
    if (desiredSignature === signature) return;
    desiredSignature = signature;
    queue = queue.then(async () => {
      if (desiredSignature !== signature) return;
      const { notifications } = await plugin.getPending();
      const byKey = new Map(desired.map(item => [JSON.stringify([smallIcon, item]), item]));
      const remove = [];
      const ids = new Set(notifications.map(item => item.id));
      for (const item of notifications) {
        if (item.extra?.kind !== channelId) continue;
        if (item.extra.owner === owner && byKey.delete(item.extra.key)) continue;
        remove.push({ id: item.id });
      }
      if (remove.length) await plugin.cancel({ notifications: remove });
      if (!byKey.size || (await plugin.checkPermissions()).display !== 'granted') return;
      await plugin.createChannel({ id: channelId, name: 'Cut reminders', importance: 3 });
      let id = 1;
      const schedule = [];
      for (const [key, item] of byKey) {
        if (item.at <= Date.now()) continue;
        while (ids.has(id)) id += 1;
        schedule.push({
          id: id++, channelId, smallIcon, title: item.title, body: item.body,
          schedule: { at: new Date(item.at), allowWhileIdle: true },
          extra: { kind: channelId, key, owner, zone: item.zone, cutId: item.cutId },
        });
      }
      if (desiredSignature === signature && schedule.length) await plugin.schedule({ notifications: schedule });
    }).catch(error => {
      if (desiredSignature !== signature) return;
      desiredSignature = undefined;
      status.textContent = error.message || 'Could not schedule phone reminders.';
    });
  }

  function openPendingCut() {
    if (!pendingTap || pendingTap.owner !== userId) return;
    const cut = getWorkspace().cuts.find(item => item.id === pendingTap.cutId && item.status === 'active');
    if (!cut) return;
    pendingTap = undefined;
    openAlert({ zone: cut.zone, cutId: cut.id });
  }

  Promise.resolve().then(() => plugin.addListener('localNotificationActionPerformed', ({ notification }) => {
    if (notification?.extra?.kind !== channelId) return;
    pendingTap = notification.extra;
    openPendingCut();
  })).catch(error => { status.textContent = error.message || 'Could not open phone reminders.'; });

  toggle.addEventListener('change', async () => {
    const owner = userId;
    const checked = toggle.checked;
    toggle.disabled = true;
    try {
      if (checked && (await plugin.requestPermissions()).display !== 'granted') {
        status.textContent = 'Allow notifications in Android settings to receive reminders.';
        toggle.checked = false;
        return;
      }
      if (owner !== userId || !owner) return;
      enabled = checked;
      localStorage.setItem(`curing-chamber.phone-reminders.${owner}`, String(enabled));
      status.textContent = '';
      desiredSignature = undefined;
      reconcile();
    } catch (error) {
      status.textContent = error.message || 'Could not change phone reminder settings.';
      toggle.checked = enabled;
    } finally {
      toggle.disabled = !userId;
    }
  });

  return {
    sync(owner, alertPreferences) {
      preferences = alertPreferences;
      if (owner !== userId) {
        userId = owner;
        try {
          enabled = !!owner && localStorage.getItem(`curing-chamber.phone-reminders.${owner}`) === 'true';
        } catch { enabled = false; }
        toggle.checked = enabled;
        toggle.disabled = !owner;
      }
      reconcile();
      openPendingCut();
    },
  };
}
