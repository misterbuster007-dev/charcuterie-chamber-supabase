import { updateChamberRanges } from './api.js?v=revert-eq-2';
import { supabase } from './supabaseClient.js';
import { parseChamberRange } from './chamberRanges.js';
import { bindSensorHistory } from './sensorHistory.js?v=dialog-buttons-1';

export function bindChamberSettings({ getChambers, getZone, onRangesSaved }) {
  const field = id => document.getElementById(id);
  const dialog = field('chamber-settings');
  const zone = field('chamber-settings-zone');
  const rangeInputs = Object.fromEntries(['temperature', 'humidity'].map(metric => [
    metric, ['low', 'high'].map(bound => field('chamber-settings-' + metric + '-' + bound)),
  ]));
  const code = field('chamber-settings-code');
  const pairingCode = field('chamber-settings-pairing-code');
  const pairButton = field('chamber-settings-pair');
  const pairName = field('chamber-settings-pair-name');
  const source = field('chamber-settings-source');
  const rename = field('chamber-settings-rename');
  const sourceName = field('chamber-settings-source-name');
  const saveName = field('chamber-settings-save-name');
  const temperatureSensor = field('chamber-settings-temperature-sensor');
  const humiditySensor = field('chamber-settings-humidity-sensor');
  const alertsEnabled = field('chamber-alerts-enabled');
  const alertsHumidityEnabled = field('chamber-alerts-humidity-enabled');
  const alertsHumidityMargin = field('chamber-alerts-humidity-margin');
  const alertsHumidityWait = field('chamber-alerts-humidity-wait');
  const alertsTemperatureEnabled = field('chamber-alerts-temperature-enabled');
  const alertsTemperatureMargin = field('chamber-alerts-temperature-margin');
  const alertsTemperatureWait = field('chamber-alerts-temperature-wait');
  const alertsSilentEnabled = field('chamber-alerts-silent-enabled');
  const alertsSilentWait = field('chamber-alerts-silent-wait');
  const alertsRepeat = field('chamber-alerts-repeat');
  const alertInputs = [alertsEnabled, alertsHumidityEnabled, alertsHumidityMargin, alertsHumidityWait,
    alertsTemperatureEnabled, alertsTemperatureMargin, alertsTemperatureWait,
    alertsSilentEnabled, alertsSilentWait, alertsRepeat];
  const alertsSave = field('chamber-alerts-save');
  const alertsStatus = field('chamber-alerts-status');
  const alertsHumidityBlock = field('chamber-alerts-humidity-block');
  const alertsTemperatureBlock = field('chamber-alerts-temperature-block');
  const alertsDetails = field('chamber-alerts-details');
  const status = field('chamber-settings-status');
  const menu = field('chamber-settings-menu');
  const sectionView = field('chamber-settings-section');
  const sectionTitle = field('chamber-settings-section-title');
  const closeButton = dialog.querySelector('.modal-head .icon-btn-muted');
  const rangeStatus = field('chamber-settings-range-status');
  const sections = {
    ranges: field('chamber-settings-ranges'),
    connect: field('chamber-settings-connect'),
    alarms: field('chamber-settings-alerts'),
  };
  const sectionNames = { ranges: 'Range', connect: 'Connect chamber', alarms: 'Alarms' };
  const link = field('chamber-settings-link');
  const disconnect = field('chamber-settings-disconnect');
  const removeConnection = field('chamber-settings-remove-connection');
  const visible = field('active-chamber-live');
  const history = bindSensorHistory();
  let userId = null;
  let sources = [];
  let choices = [];
  let previousLinks = [];
  let poll;
  let generation = 0;
  let pairingRequest = 0;
  let sourcesBeforePairing = null;
  let loadingAlerts = false;

  function showSection(name) {
    const active = name && sections[name] ? name : null;
    menu.classList.toggle('hidden', Boolean(active));
    sectionView.classList.toggle('hidden', !active);
    for (const [key, element] of Object.entries(sections)) element.classList.toggle('hidden', key !== active);
    sectionTitle.textContent = active ? sectionNames[active] : '';
    if (active) {
      const body = dialog.querySelector('.sheet-body');
      if (body) body.scrollTop = 0;
    }
  }
  for (const button of dialog.querySelectorAll('[data-chamber-section]')) {
    button.addEventListener('click', () => showSection(button.dataset.chamberSection));
  }
  if (closeButton) {
    closeButton.addEventListener('click', (event) => {
      const sectionOpen = !sectionView.classList.contains('hidden');
      if (sectionOpen) {
        event.preventDefault();
        event.stopPropagation();
        showSection(null);
      }
    });
  }
  dialog._swipeClose = () => {
    const sectionOpen = !sectionView.classList.contains('hidden');
    if (sectionOpen) showSection(null);
    else dialog.close();
  };

  function getReadings(chamber) {
    const choice = choices.find(item => item.zone === chamber);
    const bridge = sources.find(item => item.id === choice?.source_id);
    const sensors = bridge?.sensors;
    const readings = choice
      ? {
          temperature: sensors?.find(item => item.id === choice.temperature_id),
          humidity: sensors?.find(item => item.id === choice.humidity_id),
        }
      : previousLinks.find(item => item.zone === chamber)?.readings;
    if (!readings) return null;
    return {
      ...readings,
      selectable: Boolean(choice),
      publishedAt: bridge?.published_at,
      interval: bridge?.provider === 'ewelink' ? 60000 : 300000,
      isStale(kind) {
        const freshness = Date.now() - Date.parse(bridge ? bridge.published_at : readings[kind]?.measuredAt);
        return !Number.isFinite(freshness) || freshness >= 300000;
      },
    };
  }

  function render() {
    const readings = getReadings(getZone());
    visible.hidden = !readings;
    if (!readings) return;
    const metrics = [['temperature', ' °C'], ['humidity', '% RH']];
    for (const [key, unit] of metrics) {
      const sample = readings[key];
      const button = field(`active-chamber-${key}`);
      button.textContent = Number.isFinite(sample?.value) ? `${sample.value}${unit}` : '—';
      button.disabled = !readings.selectable;
      const stale = readings.isStale(key);
      button.classList.toggle('is-stale', stale);
      button.setAttribute('aria-label', `${key} history, ${button.textContent}${stale ? ', stale reading' : ''}`);
    }
    const latest = Math.max(...metrics.map(([key]) => Date.parse(readings[key]?.measuredAt) || 0));
    const timeLabel = latest ? new Date(latest).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    field('active-chamber-reading-time').textContent = timeLabel;
  }

  function setOptions(select, options, placeholder, desired) {
    const value = desired ?? select.value;
    select.replaceChildren(new Option(placeholder, ''));
    for (const [id, name] of options) select.add(new Option(name, id));
    if (options.some(([id]) => id === value)) select.value = value;
    else if (options.length === 1) select.value = options[0][0];
    select.disabled = !options.length;
  }

  function renderSensors(choice) {
    let homeAssistantIndex = 0;
    setOptions(source, sources.map(item => {
      if (item.provider === 'ewelink') return [item.id, `eWeLink · ${item.display_name}`];
      homeAssistantIndex += 1;
      return [item.id, item.display_name || `Home Assistant ${homeAssistantIndex}`];
    }), 'Choose a sensor connection', choice?.source_id);
    const selected = sources.find(item => item.id === source.value);
    const sensors = selected?.sensors || [];
    rename.hidden = !selected || selected.provider === 'ewelink';
    const selectedId = selected?.id || '';
    if (rename.dataset.sourceId !== selectedId) {
      rename.dataset.sourceId = selectedId;
      rename.open = false;
      sourceName.value = selected?.display_name || '';
    }
    removeConnection.hidden = !source.value;
    const options = kind => sensors.filter(item => item.kind === kind).map(item => [item.id, `${item.name} · ${item.id}`]);
    setOptions(temperatureSensor, options('temperature'), 'Choose a temperature sensor', choice?.temperature_id);
    setOptions(humiditySensor, options('humidity'), 'Choose a humidity sensor', choice?.humidity_id);
    link.disabled = !sources.length;
    window.syncChoicePicker?.('chamber-settings-source');
    window.syncChoicePicker?.('chamber-settings-temperature-sensor');
    window.syncChoicePicker?.('chamber-settings-humidity-sensor');
  }

  function renderLink(resetSelection = false) {
    const choice = choices.find(item => item.zone === zone.value);
    const connected = Boolean(choice || previousLinks.some(item => item.zone === zone.value));
    disconnect.hidden = !connected;
    setAlertsDisabled(!connected);
    field('chamber-settings-connection').textContent = connected
      ? 'Sensors connected to this chamber'
      : sources.length ? 'Choose the sensors for this chamber.' : 'Connect Home Assistant or eWeLink to list its sensors.';
    renderSensors(resetSelection ? choice || { source_id: '', temperature_id: '', humidity_id: '' } : undefined);
  }

  async function refresh() {
    if (!userId) return;
    const requestGeneration = generation;
    const results = await Promise.all([
      supabase.rpc('list_home_assistant_sources'),
      supabase.rpc('list_chamber_sensor_choices'),
      supabase.rpc('list_chamber_sensors'),
    ]);
    if (requestGeneration !== generation) return;
    const sourceCount = sources.length;
    if (!results[0].error) sources = results[0].data || [];
    if (!results[1].error) choices = results[1].data || [];
    if (!results[2].error) previousLinks = results[2].data || [];
    render();
    history.refresh(getReadings);
    if (dialog.open) {
      renderLink(!sourceCount);
      if (sourcesBeforePairing && !pairingCode.hidden &&
          sources.some(item => item.provider !== 'ewelink' && !sourcesBeforePairing.has(item.id))) {
        sourcesBeforePairing = null;
        pairingCode.hidden = true;
        code.value = '';
        pairName.value = '';
        status.textContent = 'Home Assistant connected. Choose your sensors below.';
      }
    }
  }

  function readRange(metric, saved, unit) {
    const [low, high] = rangeInputs[metric];
    if (low.value === '' && high.value === '') return parseChamberRange(saved) ? '' : saved || '';
    if (low.value === '' || high.value === '' || low.valueAsNumber > high.valueAsNumber) {
      throw new Error('Enter both ' + metric + ' limits, from lowest to highest.');
    }
    return low.valueAsNumber + '–' + high.valueAsNumber + unit;
  }

  function loadZone() {
    window.syncChoicePicker?.('chamber-settings-zone');
    const chamber = getChambers().find(item => item.zone_key === zone.value);
    for (const [metric, saved] of [['temperature', chamber?.temp_range], ['humidity', chamber?.humidity_range]]) {
      const pair = parseChamberRange(saved);
      rangeInputs[metric].forEach((input, index) => { input.value = pair?.[index] ?? ''; });
    }
    status.textContent = '';
    if (rangeStatus) rangeStatus.textContent = '';
    renderLink(true);
    loadAlerts();
  }

  function hasSensor() {
    const choice = choices.find(item => item.zone === zone.value);
    return Boolean(choice || (typeof previousLinks !== 'undefined' && previousLinks.some(item => item.zone === zone.value)));
  }

  function setAlertsDisabled(disabled) {
    for (const input of alertInputs) {
      if (input) input.disabled = disabled;
    }
    if (alertsDetails) alertsDetails.style.opacity = disabled ? '0.5' : '';
  }

  async function loadAlerts() {
    const chamber = getChambers().find(item => item.zone_key === zone.value);
    if (!chamber || !userId) return;
    loadingAlerts = true;
    try {
    const { data } = await supabase.from('chamber_alert_settings').select('*')
      .eq('user_id', userId).eq('chamber_id', chamber.id).maybeSingle();
    const s = data || { enabled: true, humidity_enabled: true, humidity_margin: 0, humidity_wait_minutes: 20,
      temperature_enabled: true, temperature_margin: 0, temperature_wait_minutes: 10,
      sensor_silent_enabled: true, sensor_silent_wait_minutes: 15, repeat_minutes: 60 };
    alertsEnabled.checked = s.enabled;
    if (alertsDetails) alertsDetails.style.display = s.enabled ? '' : 'none';
    alertsHumidityEnabled.checked = s.humidity_enabled;
    alertsHumidityMargin.value = s.humidity_margin;
    alertsHumidityWait.value = s.humidity_wait_minutes;
    alertsTemperatureEnabled.checked = s.temperature_enabled;
    alertsTemperatureMargin.value = s.temperature_margin;
    alertsTemperatureWait.value = s.temperature_wait_minutes;
    alertsSilentEnabled.checked = s.sensor_silent_enabled;
    alertsSilentWait.value = s.sensor_silent_wait_minutes;
    alertsRepeat.value = s.repeat_minutes;
    alertsHumidityBlock.style.display = '';
    const connected = hasSensor();
    setAlertsDisabled(!connected);
    if (!connected) {
      alertsEnabled.checked = false;
      if (alertsDetails) alertsDetails.style.display = 'none';
    } else {
      if (alertsDetails) alertsDetails.style.display = alertsEnabled.checked ? '' : 'none';
    }
    } finally {
      loadingAlerts = false;
    }
  }

  async function saveAlerts() {
    const chamber = getChambers().find(item => item.zone_key === zone.value);
    if (!chamber || !userId || loadingAlerts) return;
    if (alertsStatus) alertsStatus.textContent = '';
    try {
      const payload = {
        user_id: userId,
        chamber_id: chamber.id,
        enabled: alertsEnabled.checked,
        humidity_enabled: alertsHumidityEnabled.checked,
        humidity_margin: Number(alertsHumidityMargin.value || 0),
        humidity_wait_minutes: Number(alertsHumidityWait.value || 20),
        temperature_enabled: alertsTemperatureEnabled.checked,
        temperature_margin: Number(alertsTemperatureMargin.value || 0),
        temperature_wait_minutes: Number(alertsTemperatureWait.value || 10),
        sensor_silent_enabled: alertsSilentEnabled.checked,
        sensor_silent_wait_minutes: Number(alertsSilentWait.value || 15),
        repeat_minutes: Number(alertsRepeat.value || 0),
      };
      const { error } = await supabase.from('chamber_alert_settings').upsert(payload, { onConflict: 'user_id,chamber_id' });
      if (error) throw error;
    } catch (error) {
      if (alertsStatus) alertsStatus.textContent = error.message || 'Could not save alerts.';
    }
  }

  // Auto-save on change/blur.
  const alertAutoIds = ['chamber-alerts-enabled', 'chamber-alerts-humidity-enabled',
    'chamber-alerts-temperature-enabled', 'chamber-alerts-silent-enabled'];
  for (const id of alertAutoIds) {
    const el = field(id);
    if (el) el.addEventListener('change', saveAlerts);
  }
  for (const id of ['chamber-alerts-humidity-margin', 'chamber-alerts-humidity-wait',
    'chamber-alerts-temperature-margin', 'chamber-alerts-temperature-wait',
    'chamber-alerts-silent-wait', 'chamber-alerts-repeat']) {
    const el = field(id);
    if (el) {
      el.addEventListener('blur', saveAlerts);
      el.addEventListener('change', saveAlerts);
    }
  }
  // Toggle details on master change also saves.
  alertsEnabled.addEventListener('change', saveAlerts);

  alertsEnabled.addEventListener('change', () => {
    const on = alertsEnabled.checked;
    if (alertsDetails) alertsDetails.style.display = on ? '' : 'none';
    alertsHumidityEnabled.checked = on;
    alertsTemperatureEnabled.checked = on;
    alertsSilentEnabled.checked = on;
  });

  zone.addEventListener('change', loadZone);
  for (const key of ['temperature', 'humidity']) {
    field(`active-chamber-${key}`).addEventListener('click', () => {
      const zone = getZone();
      history.open(zone, getReadings(zone), getChambers().find(chamber => chamber.zone_key === zone));
    });
  }
  source.addEventListener('change', () => renderSensors({ source_id: source.value, temperature_id: '', humidity_id: '' }));
  field('chamber-settings-ranges').addEventListener('submit', async event => {
    event.preventDefault();
    const chamber = getChambers().find(item => item.zone_key === zone.value);
    if (!chamber) return;
    const button = field('chamber-settings-save');
    const requestGeneration = generation;
    button.disabled = true;
    button.textContent = 'Saving…';
    try {
      const updated = await updateChamberRanges(chamber.id, {
        tempRange: readRange('temperature', chamber.temp_range, '°C'),
        humidityRange: readRange('humidity', chamber.humidity_range, '% RH'),
      });
      if (requestGeneration !== generation) return;
      onRangesSaved(updated);
      dialog.close();
    } catch (error) {
      if (requestGeneration === generation) {
        if (rangeStatus) rangeStatus.textContent = error.message || 'Could not save chamber ranges.';
      }
    } finally {
      button.disabled = false;
      button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>Save ranges';
    }
  });

  pairButton.addEventListener('click', async () => {
    const requestGeneration = generation;
    const request = ++pairingRequest;
    pairButton.disabled = true;
    try {
      const name = pairName.value.trim();
      const { data, error } = name
        ? await supabase.rpc('create_named_home_assistant_pairing', { source_name: name })
        : await supabase.rpc('create_home_assistant_pairing');
      if (requestGeneration !== generation || request !== pairingRequest || !dialog.open) return;
      if (error || !data) throw error || new Error('Could not start Home Assistant pairing.');
      sourcesBeforePairing = new Set(sources.map(item => item.id));
      code.value = data;
      pairingCode.hidden = false;
      code.focus();
      code.select();
      status.textContent = 'Pairing code ready for 10 minutes.';
    } catch (error) {
      if (requestGeneration === generation && request === pairingRequest && dialog.open) {
        status.textContent = error.message || 'Could not start Home Assistant pairing.';
      }
    } finally {
      if (request === pairingRequest) pairButton.disabled = false;
    }
  });

  saveName.addEventListener('click', async () => {
    const bridgeId = source.value;
    if (!bridgeId || rename.hidden) return;
    const name = sourceName.value.trim();
    const requestGeneration = generation;
    saveName.disabled = true;
    try {
      const { data, error } = await supabase.rpc('rename_home_assistant_connection', {
        bridge_id: bridgeId, source_name: name,
      });
      if (requestGeneration !== generation || !dialog.open) return;
      if (error || !data) throw error || new Error('Could not save this connection name.');
      await refresh();
      if (requestGeneration !== generation || !dialog.open) return;
      if (source.value === bridgeId) {
        rename.open = false;
        sourceName.value = name;
      }
      status.textContent = name ? 'Connection name saved.' : 'Connection name cleared.';
    } catch (error) {
      if (requestGeneration === generation && dialog.open) status.textContent = error.message || 'Could not save this connection name.';
    } finally {
      saveName.disabled = false;
    }
  });

  const ewelink = field('chamber-settings-ewelink');
  const capacitor = window.Capacitor;
  const nativeOAuth = capacitor?.getPlatform?.() === 'android' && capacitor.isPluginAvailable?.('ChamberOAuth')
    ? capacitor.Plugins.ChamberOAuth : null;
  const ewelinkStorage = nativeOAuth ? localStorage : sessionStorage;
  const ewelinkKey = 'curing-chamber-ewelink';
  const ewelinkHash = '#ewelink-connected=';
  let nativeReturn;

  function openEwelinkReturn() {
    const webReturn = window.location.hash.startsWith(ewelinkHash);
    const returnedState = webReturn ? window.location.hash.slice(ewelinkHash.length) : nativeReturn;
    if (!returnedState || !userId || !getChambers().length) return;

    nativeReturn = undefined;
    if (webReturn) {
      const url = new URL(window.location.href);
      url.hash = '';
      window.history.replaceState(window.history.state, '', url.href);
    }

    let pending;
    try {
      pending = JSON.parse(ewelinkStorage.getItem(ewelinkKey));
    } catch {
      return;
    }
    if (pending?.state !== returnedState || pending.userId !== userId || pending.expiresAt < Date.now()) return;

    ewelinkStorage.removeItem(ewelinkKey);
    openSettings(pending.zone);
    showSection('connect');
    status.textContent = 'eWeLink connected. Choose your sensors below.';
  }

  function listenForEwelink(event, handler) {
    if (!nativeOAuth) return;
    try {
      Promise.resolve(nativeOAuth.addListener(event, handler)).catch(error => {
        console.warn('Could not register the eWeLink tab listener:', error);
      });
    } catch (error) {
      console.warn('Could not register the eWeLink tab listener:', error);
    }
  }

  listenForEwelink('ewelinkReturn', ({ state }) => {
    nativeReturn = state;
    openEwelinkReturn();
  });

  listenForEwelink('ewelinkTabClosed', () => {
    if (userId && dialog.open && ewelinkStorage.getItem(ewelinkKey)) {
      status.textContent = 'eWeLink sign-in tab closed. Reopen it to try again.';
    }
  });

  window.addEventListener('hashchange', openEwelinkReturn);
  ewelink.addEventListener('click', async () => {
    ewelink.disabled = true;
    status.textContent = 'Opening eWeLink sign-in…';
    try {
      const startingUser = userId;
      const startingZone = zone.value;
      let returnTo = nativeOAuth ? 'android' : 'web';
      if (typeof nativeOAuth?.getReturnTarget === 'function') {
        const target = await nativeOAuth.getReturnTarget().catch(() => null);
        if (target?.target === 'android-charcuterie-hub') returnTo = target.target;
      }
      const { data, error } = await supabase.functions.invoke('ewelink-oauth', {
        body: { returnTo },
      });
      if (startingUser !== userId) throw new Error('Your sign-in changed. Open Chamber settings and try again.');
      if (error || !data?.url) throw new Error('Could not start eWeLink sign-in.');
      const url = new URL(data.url);
      const state = url.searchParams.get('state');
      if (url.origin !== 'https://c2ccdn.coolkit.cc' || url.pathname !== '/oauth/index.html' || !state) {
        throw new Error('Could not verify the eWeLink sign-in link.');
      }
      ewelinkStorage.setItem(ewelinkKey, JSON.stringify({
        state, userId: startingUser, zone: startingZone, expiresAt: Date.now() + 15 * 60000,
      }));
      if (nativeOAuth) {
        await nativeOAuth.openEwelink({ url: url.href });
        if (ewelinkStorage.getItem(ewelinkKey)) status.textContent = 'Finish signing in in the eWeLink tab.';
      } else {
        window.location.assign(url.href);
      }
    } catch (error) {
      status.textContent = error.message || 'Could not start eWeLink sign-in.';
    } finally {
      ewelink.disabled = false;
    }
  });

  field('chamber-settings-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.value);
      status.textContent = 'Pairing code copied.';
    } catch {
      code.focus();
      code.select();
      status.textContent = 'The code is selected. Use your device’s Copy command.';
    }
  });

  field('chamber-settings-pairing').addEventListener('submit', async event => {
    event.preventDefault();
    if (!source.value || !temperatureSensor.value || !humiditySensor.value) {
      status.textContent = 'Choose a connection and both sensors.';
      return;
    }
    const requestGeneration = generation;
    link.disabled = true;
    link.textContent = 'Saving…';
    try {
      const { data, error } = await supabase.rpc('save_chamber_sensor_choice', {
        chamber_zone: zone.value,
        bridge_id: source.value,
        temp_entity: temperatureSensor.value,
        humidity_entity: humiditySensor.value,
      });
      if (requestGeneration !== generation) return;
      if (error || !data) {
        status.textContent = 'Could not save those sensors. Check that the connection is still available.';
        return;
      }
      await refresh();
      if (requestGeneration === generation) dialog.close();
    } finally {
      link.disabled = !sources.length;
      link.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>Save sensors';
    }
  });

  disconnect.addEventListener('click', async () => {
    const removeSensors = window.openConfirmModal ? await window.openConfirmModal({ title: 'Remove sensors?', message: 'Remove the sensors from this chamber?', confirmLabel: 'Remove sensors' }) : window.confirm('Remove the sensors from this chamber?');
    if (!removeSensors) return;
    const requestGeneration = generation;
    disconnect.disabled = true;
    try {
      const method = choices.some(item => item.zone === zone.value)
        ? 'clear_chamber_sensor_choice' : 'disconnect_chamber_sensor';
      const { error } = await supabase.rpc(method, { chamber_zone: zone.value });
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

  removeConnection.addEventListener('click', async () => {
    const bridgeId = source.value;
    if (!bridgeId) return;
    if (choices.some(choice => choice.source_id === bridgeId)) {
      status.textContent = 'This connection is still assigned to a chamber. Switch that chamber to another connection or disconnect its feed first.';
      return;
    }
    const name = source.selectedOptions[0].textContent;
    const removeConnectionConfirmed = window.openConfirmModal ? await window.openConfirmModal({ title: 'Remove connection?', message: `Remove ${name}? You’ll need a new pairing code to connect it again.`, confirmLabel: 'Remove connection' }) : window.confirm(`Remove ${name}? You’ll need a new pairing code to connect it again.`);
    if (!removeConnectionConfirmed) return;
    const requestGeneration = generation;
    removeConnection.disabled = true;
    try {
      const { data, error } = await supabase.rpc('remove_home_assistant_connection', { bridge_id: bridgeId });
      if (requestGeneration !== generation) return;
      if (error || !data) {
        status.textContent = error?.message || 'Could not remove this connection.';
        return;
      }
      await refresh();
      if (requestGeneration === generation) status.textContent = `${name} removed.`;
    } finally {
      removeConnection.disabled = false;
    }
  });

  function openSettings(requestedZone) {
    if (dialog.open && !requestedZone) return;
    const current = requestedZone || getZone();
    const next = current === 'completed' ? 'curing' : current;
    zone.value = ['curing', 'fermentation', 'fridge'].includes(next) ? next : 'curing';
    loadZone();
    if (!dialog.open) {
      showSection(null);
      dialog.showModal();
    }
    refresh();
  }

  function openPairingLink() {
    if (!userId) return;
    const url = new URL(window.location.href);
    const hashMatch = url.hash === '#pair-home-assistant';
    const queryMatch = url.searchParams.get('pair') === 'home-assistant';
    if (!hashMatch && !queryMatch) return;
    if (hashMatch) url.hash = '';
    if (queryMatch) url.searchParams.delete('pair');
    window.history.replaceState(window.history.state, '', url.href);
    openSettings();
    showSection('connect');
    pairName.focus();
  }

  window.addEventListener('hashchange', openPairingLink);
  dialog.addEventListener('close', () => {
    showSection(null);
    pairingRequest += 1;
    sourcesBeforePairing = null;
    pairButton.disabled = false;
    code.value = '';
    pairName.value = '';
    pairingCode.hidden = true;
    rename.open = false;
  });
  return {
    dialog,
    open: openSettings,
    openPairingLink,
    openEwelinkReturn,
    render,
    getReadings,
    setUser(id) {
      if (id === userId) return;
      generation += 1;
      userId = id;
      sources = [];
      choices = [];
      previousLinks = [];
      clearInterval(poll);
      render();
      if (!id) {
        dialog.close();
        history.close();
        return;
      }
      refresh();
      poll = setInterval(refresh, 15000);
    },
  };
}
