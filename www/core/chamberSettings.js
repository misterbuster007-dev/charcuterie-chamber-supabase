import { updateChamberRanges } from './api.js?v=summary-timing';
import { supabase } from './supabaseClient.js';

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function bindChamberSettings({ getChambers, getZone, onRangesSaved }) {
  const field = id => document.getElementById(id);
  const dialog = field('chamber-settings');
  const zone = field('chamber-settings-zone');
  const temperature = field('chamber-settings-temperature');
  const humidity = field('chamber-settings-humidity');
  const code = field('chamber-settings-code');
  const status = field('chamber-settings-status');
  const link = field('chamber-settings-link');
  const disconnect = field('chamber-settings-disconnect');
  const visible = field('active-chamber-live');
  let userId = null;
  let links = [];
  let poll;
  let generation = 0;

  function render() {
    const readings = links.find(item => item.zone === getZone())?.readings;
    visible.hidden = !readings;
    visible.textContent = '';
    if (!readings) return;
    const now = Date.now();
    const metrics = [['temperature', ' °C'], ['humidity', '% RH']];
    const values = metrics.map(([key, unit]) => {
      const sample = readings[key];
      if (!Number.isFinite(sample?.value)) return '—';
      const age = now - Date.parse(sample.measuredAt);
      return `${sample.value}${unit}${!Number.isFinite(age) || age >= 300000 ? ' (stale)' : ''}`;
    });
    const latest = Math.max(...metrics.map(([key]) => Date.parse(readings[key]?.measuredAt) || 0));
    const timeLabel = latest ? new Date(latest).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    visible.textContent = `${values.join(' · ')}${timeLabel ? ` · ${timeLabel}` : ''}`;
  }

  function renderLink() {
    const connected = links.some(item => item.zone === zone.value);
    disconnect.hidden = !connected;
    field('chamber-settings-connection').textContent = connected ? 'Home Assistant feed connected' : 'No sensor feed connected';
  }

  async function refresh() {
    if (!userId) return;
    const requestGeneration = generation;
    const { data, error } = await supabase.rpc('list_chamber_sensors');
    if (requestGeneration !== generation) return;
    if (!error) links = data || [];
    render();
    renderLink();
  }

  function loadZone() {
    const chamber = getChambers().find(item => item.zone_key === zone.value);
    temperature.value = chamber?.temp_range || '';
    humidity.value = chamber?.humidity_range || '';
    status.textContent = '';
    renderLink();
  }

  zone.addEventListener('change', loadZone);
  field('chamber-settings-ranges').addEventListener('submit', async event => {
    event.preventDefault();
    const chamber = getChambers().find(item => item.zone_key === zone.value);
    if (!chamber) return;
    const button = field('chamber-settings-save');
    const requestGeneration = generation;
    button.disabled = true;
    try {
      const updated = await updateChamberRanges(chamber.id, { tempRange: temperature.value, humidityRange: humidity.value });
      if (requestGeneration !== generation) return;
      onRangesSaved(updated);
      status.textContent = 'Chamber ranges saved.';
    } catch (error) {
      if (requestGeneration === generation) status.textContent = error.message || 'Could not save chamber ranges.';
    } finally {
      button.disabled = false;
    }
  });

  field('chamber-settings-pairing').addEventListener('submit', async event => {
    event.preventDefault();
    const token = code.value.trim().split('#').at(-1);
    if (!uuidPattern.test(token)) {
      status.textContent = 'Paste the private Home Assistant preview link or its connection code.';
      return;
    }
    const requestGeneration = generation;
    link.disabled = true;
    try {
      const { data, error } = await supabase.rpc('link_chamber_sensor', { token, chamber_zone: zone.value });
      if (requestGeneration !== generation) return;
      if (error || !data) {
        status.textContent = error?.code === '23505'
          ? 'This chamber already has a connected feed.'
          : 'Could not link that feed. Check the code and make sure it has not expired.';
        return;
      }
      code.value = '';
      await refresh();
      if (requestGeneration === generation) status.textContent = 'Sensor feed connected.';
    } finally {
      link.disabled = false;
    }
  });

  disconnect.addEventListener('click', async () => {
    if (!window.confirm('Disconnect this Home Assistant feed from the app? A new connection code is needed to link it again.')) return;
    const requestGeneration = generation;
    disconnect.disabled = true;
    try {
      const { error } = await supabase.rpc('disconnect_chamber_sensor', { chamber_zone: zone.value });
      if (requestGeneration !== generation) return;
      if (error) status.textContent = 'Could not disconnect the feed.';
      else {
        await refresh();
        if (requestGeneration === generation) status.textContent = 'Sensor feed disconnected.';
      }
    } finally {
      disconnect.disabled = false;
    }
  });

  dialog.addEventListener('close', () => { code.value = ''; });
  return {
    dialog,
    open() {
      const current = getZone();
      zone.value = current === 'completed' ? 'curing' : current;
      loadZone();
      dialog.showModal();
      refresh();
    },
    render,
    setUser(id) {
      if (id === userId) return;
      generation += 1;
      userId = id;
      links = [];
      clearInterval(poll);
      render();
      if (!id) {
        dialog.close();
        return;
      }
      refresh();
      poll = setInterval(refresh, 15000);
    },
  };
}
