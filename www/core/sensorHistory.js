import { supabase } from './supabaseClient.js';

const fiveMinutes = 300000;
const labels = {
  temperature: { title: 'Temperature', unit: ' °C', css: '--amber' },
  humidity: { title: 'Humidity', unit: '% RH', css: '--sky' },
};

export function bindSensorHistory() {
  const field = id => document.getElementById(id);
  const dialog = field('sensor-history');
  const chart = field('sensor-history-chart');
  const plot = field('sensor-history-plot');
  const status = field('sensor-history-status');
  const exportButton = field('sensor-history-export');
  const shareButton = field('sensor-history-share');
  const exportStatus = field('sensor-history-export-status');
  const exportFallback = field('sensor-history-export-fallback');
  const exportText = field('sensor-history-export-text');
  let zone;
  let kind;
  let days = 1;
  let rows = [];
  let request = 0;
  const native = window.Capacitor?.isNativePlatform?.() === true;
  const files = window.Capacitor?.Plugins?.ChamberFiles;
  const canShareFile = !native && typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' && typeof File === 'function' &&
    navigator.canShare({ files: [new File([''], 'sensor.csv', { type: 'text/csv' })] });
  shareButton.hidden = typeof files?.shareCsv !== 'function' && !canShareFile;

  function draw(from, to) {
    const ctx = chart.getContext('2d');
    const colors = getComputedStyle(document.documentElement);
    const { width, height } = chart;
    const padding = { left: 66, right: 12, top: 26, bottom: 40 };
    const x = time => padding.left + (time - from) / Math.max(fiveMinutes, to - from) * (width - padding.left - padding.right);
    const values = rows.map(row => row[1]);
    const low = Math.floor(Math.min(...values));
    const high = Math.max(low + 1, Math.ceil(Math.max(...values)));
    const y = value => height - padding.bottom - (value - low) / (high - low) * (height - padding.bottom - padding.top);
    ctx.clearRect(0, 0, width, height);
    ctx.font = '20px system-ui';
    ctx.fillStyle = colors.getPropertyValue('--muted');
    ctx.strokeStyle = colors.getPropertyValue('--border');
    ctx.lineWidth = 1;
    for (let index = 0; index <= 4; index++) {
      const tick = low + (high - low) * index / 4;
      ctx.fillText(String(tick), 5, y(tick) + 7);
      ctx.beginPath();
      ctx.moveTo(padding.left, y(tick));
      ctx.lineTo(width - padding.right, y(tick));
      ctx.stroke();
    }
    for (let index = 0; index <= 4; index++) {
      const column = x(from + (to - from) * index / 4);
      ctx.beginPath();
      ctx.moveTo(column, padding.top);
      ctx.lineTo(column, height - padding.bottom);
      ctx.stroke();
    }
    const format = new Intl.DateTimeFormat(undefined, days === 1
      ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' });
    const end = format.format(to);
    const midpoint = format.format(from + (to - from) / 2);
    ctx.fillText(format.format(from), padding.left, height - 8);
    ctx.fillText(midpoint, x(from + (to - from) / 2) - ctx.measureText(midpoint).width / 2, height - 8);
    ctx.fillText(end, width - ctx.measureText(end).width - padding.right, height - 8);
    ctx.strokeStyle = colors.getPropertyValue(labels[kind].css);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 3;
    let previous;
    for (const [bucket, value] of rows) {
      const time = Math.max(from, Date.parse(bucket));
      if (previous && time - previous.time <= fiveMinutes * 1.5) {
        ctx.beginPath();
        ctx.moveTo(x(previous.time), y(previous.value));
        ctx.lineTo(x(time), y(value));
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x(time), y(value), 2.8, 0, Math.PI * 2);
      ctx.fill();
      previous = { time, value };
    }
  }

  async function load() {
    const current = ++request;
    rows = [];
    exportButton.disabled = true;
    shareButton.disabled = true;
    exportStatus.textContent = '';
    exportFallback.hidden = true;
    exportFallback.open = false;
    exportText.value = '';
    plot.setAttribute('aria-busy', 'true');
    status.textContent = 'Loading history…';
    const now = new Date();
    const since = new Date(now);
    if (days === 1) since.setHours(0, 0, 0, 0);
    else since.setDate(since.getDate() - days);
    const { data, error } = await supabase.rpc('read_chamber_sensor_history', {
      chamber_zone: zone, sensor_kind: kind, from_time: since.toISOString(),
    });
    if (current !== request || !dialog.open) return;
    plot.setAttribute('aria-busy', 'false');
    if (error) {
      chart.hidden = true;
      status.textContent = 'Could not load sensor history.';
      return;
    }
    rows = Array.isArray(data) ? data.filter(row => Number.isFinite(row[1])) : [];
    if (!rows.length) {
      chart.hidden = true;
      status.textContent = 'No readings recorded in this range yet.';
      return;
    }
    const values = rows.map(row => row[1]);
    status.textContent = `${rows.length} readings · ${Math.min(...values)}–${Math.max(...values)}${labels[kind].unit}`;
    chart.hidden = false;
    exportButton.disabled = false;
    shareButton.disabled = false;
    draw(since.getTime(), now.getTime());
  }

  const controls = [...dialog.querySelectorAll('[data-history-days]')];
  for (const button of controls) {
    button.addEventListener('click', () => {
      days = Number(button.dataset.historyDays);
      for (const option of controls) option.setAttribute('aria-pressed', String(option === button));
      load();
    });
  }
  function makeExport() {
    const csv = [`interval_start_utc,measured_at_utc,${kind}`, ...rows.map(([bucket, value, measured]) =>
      `${new Date(bucket).toISOString()},${new Date(measured).toISOString()},${value}`
    )].join('\r\n');
    const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '-');
    return { name: `${zone}-${kind}-${stamp}Z.csv`, csv };
  }

  shareButton.addEventListener('click', async () => {
    if (!rows.length) return;
    const { name, csv } = makeExport();
    shareButton.disabled = true;
    try {
      if (typeof files?.shareCsv === 'function') await files.shareCsv({ name, csv });
      else await navigator.share({ files: [new File([csv], name, { type: 'text/csv' })] });
      exportStatus.textContent = 'Share sheet opened.';
    } catch (error) {
      exportStatus.textContent = error.name === 'AbortError' ? 'Share canceled.' : 'Could not open sharing. Try Save CSV.';
    } finally {
      shareButton.disabled = !rows.length;
    }
  });

  exportButton.addEventListener('click', async () => {
    if (!rows.length) return;
    const { name, csv } = makeExport();
    if (native && typeof files?.saveCsv === 'function') {
      exportButton.disabled = true;
      try {
        const result = await files.saveCsv({ name, csv });
        exportStatus.textContent = result.saved ? `Saved ${name}.` : 'Save canceled.';
      } catch {
        exportStatus.textContent = 'Could not save the file. You can copy the CSV below.';
        exportText.value = csv;
        exportFallback.hidden = false;
        exportFallback.open = true;
      } finally {
        exportButton.disabled = !rows.length;
      }
      return;
    }

    if (native) {
      exportText.value = csv;
      exportFallback.hidden = false;
      exportFallback.open = true;
      exportStatus.textContent = 'Copy the CSV below, or update the APK to save it as a file.';
      return;
    }

    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    exportStatus.textContent = `Download requested for ${name}.`;
    exportText.value = csv;
    exportFallback.hidden = false;
  });
  field('sensor-history-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(exportText.value);
      exportStatus.textContent = 'CSV copied.';
    } catch {
      exportText.focus();
      exportText.select();
      exportStatus.textContent = 'Select Copy to copy the CSV.';
    }
  });
  dialog.addEventListener('close', () => { request += 1; });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  return {
    open(chamber, metric) {
      zone = chamber;
      kind = metric;
      days = 1;
      chart.hidden = true;
      for (const button of controls) button.setAttribute('aria-pressed', String(button.dataset.historyDays === '1'));
      field('sensor-history-title').textContent = `${labels[kind].title} history`;
      dialog.showModal();
      load();
    },
    close() { dialog.close(); },
  };
}
