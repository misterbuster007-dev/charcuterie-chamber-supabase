import { supabase } from './supabaseClient.js';
import { parseChamberRange } from './chamberRanges.js';

const fiveMinutes = 300000;

function historyReadingKey(readings) {
  const published = Date.parse(readings?.publishedAt);
  return Number.isFinite(published) ? String(Math.floor(published / 60000))
    : readings?.temperature?.measuredAt ?? readings?.humidity?.measuredAt;
}
const labels = {
  temperature: { title: 'Temperature', unit: ' °C', css: '--chamber-temperature' },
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
  let days = 1;
  let rows = [];
  let request = 0;
  let chamberRanges;
  let timeline;
  let frame;
  let readingKey;
  let maxGap = fiveMinutes * 1.5;
  const native = window.Capacitor?.isNativePlatform?.() === true;
  const files = window.Capacitor?.Plugins?.ChamberFiles;
  const canShareFile = !native && typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' && typeof File === 'function' &&
    navigator.canShare({ files: [new File([''], 'sensor.csv', { type: 'text/csv' })] });
  shareButton.hidden = typeof files?.shareCsv !== 'function' && !canShareFile;

  function renderReadings(readings) {
    field('cellar-readings').replaceChildren(...Object.entries(labels).map(([metric, label]) => {
      const tile = document.createElement('div');
      tile.className = 'cellar-reading';
      const name = document.createElement('span');
      name.textContent = label.title;
      const value = document.createElement('strong');
      const sample = readings?.[metric];
      value.textContent = Number.isFinite(sample?.value) ? `${sample.value}${label.unit}` : 'Unavailable';
      const freshness = document.createElement('small');
      freshness.textContent = Number.isFinite(sample?.value)
        ? readings.isStale(metric) ? 'Last known reading' : 'Live reading'
        : 'No reading';
      tile.append(name, value, freshness);
      return tile;
    }));
  }

  function draw(from, to, series, gap = maxGap, bounds = {}, means = {}) {
    const ctx = chart.getContext('2d');
    const colors = getComputedStyle(document.documentElement);
    const { width, height } = chart;
    const left = 60, right = width - 58, top = 18, bottom = height - 46;
    const x = time => left + (time - from) / Math.max(fiveMinutes, to - from) * (right - left);
    const plotWidth = x(to) - left;
    const style = name => colors.getPropertyValue(name).trim();
    ctx.clearRect(0, 0, width, height);

    const tracks = Object.entries(series).map(([metric, values]) => {
      const rawRange = metric === 'temperature' ? chamberRanges?.temp_range : chamberRanges?.humidity_range;
      const range = parseChamberRange(rawRange);
      const readings = bounds[metric] ?? values.map(row => row[1]);
      const temperature = metric === 'temperature';
      const center = (temperature ? range?.[0] : range?.[1]) ?? (temperature ? 10 : 80);
      const step = temperature ? 1 : 2;
      const targetExtent = Math.max(step, ...(range ?? []).map(value => Math.abs(value - center)));
      const readingExtent = readings.reduce((extent, value) => Math.max(extent, Math.abs(value - center)), 0);
      const span = Math.ceil(Math.max(targetExtent + step * .5, readingExtent + step * .25) / step) * step;
      const low = center - span;
      const high = center + span;
      const y = value => bottom - (value - low) / (high - low) * (bottom - top);
      return { metric, values, range, low, high, y, color: style(labels[metric].css) };
    });

    for (const track of tracks) {
      if (!track.range || track.range[1] <= track.range[0]) continue;
      ctx.fillStyle = track.color;
      const upper = track.y(track.range[1]);
      const lower = track.y(track.range[0]);
      const humidity = track.metric === 'humidity';
      const edge = humidity ? right - 3 : left + 3;
      const inward = humidity ? -13 : 8;
      ctx.globalAlpha = humidity ? 0.24 : 0.12;
      ctx.fillRect(left, upper, plotWidth, lower - upper);
      ctx.globalAlpha = humidity ? 1 : 0.75;
      ctx.strokeStyle = track.color;
      ctx.lineWidth = humidity ? 3 : 2;
      ctx.beginPath();
      ctx.moveTo(edge + inward, upper);
      ctx.lineTo(edge, upper);
      ctx.lineTo(edge, lower);
      ctx.lineTo(edge + inward, lower);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const targets = field('sensor-history-targets');
    targets.replaceChildren(...tracks.filter(track => track.range && track.range[1] > track.range[0]).map(track => {
      const item = document.createElement('span');
      item.className = 'history-target-' + track.metric;
      item.textContent = 'Target ' + track.range.join('–') + labels[track.metric].unit;
      return item;
    }));

    ctx.font = '16px system-ui';
    ctx.strokeStyle = style('--muted');
    ctx.globalAlpha = 0.32;
    ctx.lineWidth = 1;
    for (let index = 0; index <= 8; index++) {
      ctx.globalAlpha = 0.32;
      const row = top + (bottom - top) * index / 8;
      const column = left + plotWidth * index / 8;
      ctx.beginPath();
      ctx.moveTo(left, row);
      ctx.lineTo(left + plotWidth, row);
      ctx.moveTo(column, top);
      ctx.lineTo(column, bottom);
      ctx.stroke();
      ctx.globalAlpha = 1;
      for (const track of tracks) {
        const tick = track.high - (track.high - track.low) * index / 8;
        ctx.fillStyle = track.color;
        ctx.textAlign = track.metric === 'temperature' ? 'right' : 'left';
        ctx.fillText(track.metric === 'temperature' ? tick.toFixed(1) + '°C' : Number(tick.toFixed(1)) + '%',
          track.metric === 'temperature' ? left - 8 : right + 8, row + 6);
      }
    }

    const format = new Intl.DateTimeFormat(undefined, days === 1
      ? { hour: 'numeric', minute: '2-digit' }
      : { month: 'short', day: 'numeric' });
    const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
    ctx.fillStyle = style('--muted');
    ctx.textAlign = 'center';
    const bottomTicks = 4;
    for (let index = 0; index <= bottomTicks; index++) {
      const ratio = index / bottomTicks;
      const tickTime = from + (to - from) * ratio;
      const tickX = left + plotWidth * ratio;
      ctx.fillText(format.format(tickTime), tickX, height - (days === 7 ? 25 : 13));
      if (days === 7) ctx.fillText(timeFormat.format(tickTime), tickX, height - 7);
    }
    ctx.textAlign = 'left';

    for (const track of tracks) {
      ctx.strokeStyle = ctx.fillStyle = track.color;
      const mean = means[track.metric];
      if (Number.isFinite(mean)) {
        ctx.globalAlpha = 0.6;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([12, 7]);
        ctx.beginPath();
        ctx.moveTo(left, track.y(mean));
        ctx.lineTo(right, track.y(mean));
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.lineWidth = 3;
      ctx.setLineDash(track.metric === 'humidity' ? [6, 5] : []);
      ctx.beginPath();
      let previous;
      for (const [bucket, value] of track.values) {
        const time = Math.max(from, Date.parse(bucket));
        const point = { time, x: x(time), y: track.y(value) };
        if (previous && time - previous.time <= gap) {
          const midpoint = (previous.x + point.x) / 2;
          ctx.bezierCurveTo(midpoint, previous.y, midpoint, point.y, point.x, point.y);
        } else {
          ctx.moveTo(point.x, point.y);
        }
        previous = point;
      }
      ctx.stroke();
      ctx.setLineDash([]);
      for (const [index, [bucket, value]] of track.values.entries()) {
        const time = Date.parse(bucket);
        const before = Date.parse(track.values[index - 1]?.[0]);
        const after = Date.parse(track.values[index + 1]?.[0]);
        if (track.values.length > 60 && (time - before <= gap || after - time <= gap)) continue;
        ctx.beginPath();
        ctx.arc(x(Math.max(from, time)), track.y(value), 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const badges = tracks.filter(track => Number.isFinite(means[track.metric])).map(track => ({
      color: track.color,
      inRange: track.range && means[track.metric] >= track.range[0] && means[track.metric] <= track.range[1],
      y: Math.min(bottom - 11, Math.max(top + 11, track.y(means[track.metric]))),
      text: 'Avg ' + means[track.metric].toFixed(1) + labels[track.metric].unit,
    })).sort((a, b) => a.y - b.y);
    if (badges.length === 2 && badges[1].y - badges[0].y < 23) {
      badges[1].y = Math.min(bottom - 11, badges[0].y + 23);
      badges[0].y = badges[1].y - 23;
    }
    ctx.font = '600 16px system-ui';
    ctx.textAlign = 'center';
    const centerX = (left + right) / 2;
    for (const badge of badges) {
      if (badge.inRange) {
        const badgeWidth = ctx.measureText(badge.text).width + 14;
        ctx.fillStyle = badge.color;
        ctx.globalAlpha = 0.18;
        ctx.beginPath();
        ctx.roundRect(centerX - badgeWidth / 2, badge.y - 10, badgeWidth, 20, 5);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = style('--bg-card');
      ctx.lineWidth = 3;
      ctx.strokeText(badge.text, centerX, badge.y + 5);
      ctx.fillStyle = badge.color;
      ctx.fillText(badge.text, centerX, badge.y + 5);
    }
  }

  function drawWindow() {
    if (!timeline) return;
    const { from, to, series, windowSize, bounds, gap, means } = timeline;
    const maxScroll = plot.scrollWidth - plot.clientWidth;
    const offset = maxScroll > 0 ? (to - from - windowSize) * plot.scrollLeft / maxScroll : 0;
    const start = from + Math.max(0, offset);
    const end = start + windowSize;
    const visible = Object.fromEntries(Object.entries(series).map(([metric, values]) =>
      [metric, values.filter(([time]) => Date.parse(time) >= start && Date.parse(time) <= end)]));
    draw(start, end, visible, gap, bounds, means);
  }

  plot.addEventListener('scroll', () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(drawWindow);
  }, { passive: true });

  async function load(background = false) {
    const current = ++request;
    if (!background) {
      rows = [];
      exportButton.disabled = true;
      shareButton.disabled = true;
      exportStatus.textContent = '';
      exportFallback.hidden = true;
      exportFallback.open = false;
      exportText.value = '';
      plot.setAttribute('aria-busy', 'true');
      status.textContent = 'Loading history…';
    }
    const now = new Date();
    const since = new Date(now);
    if (days === 1) since.setHours(0, 0, 0, 0);
    else since.setDate(since.getDate() - days);
    const results = await Promise.all(Object.keys(labels).map(async metric => {
      const { data, error } = await supabase.rpc('read_chamber_sensor_history', {
        chamber_zone: zone, sensor_kind: metric, from_time: since.toISOString(),
      });
      const values = Array.isArray(data) ? data.filter(row => Number.isFinite(row[1]) && Number.isFinite(Date.parse(row[0]))) : [];
      return [metric, values, error];
    }));
    if (current !== request || !dialog.open) return;
    if (background && results.some(([, , error]) => error)) return;
    plot.setAttribute('aria-busy', 'false');
    const series = Object.fromEntries(results.map(([metric, values]) => [metric, values]));
    rows = Object.entries(series).flatMap(([metric, readings]) =>
      readings.map(reading => [metric, ...reading])).sort((a, b) => Date.parse(a[1]) - Date.parse(b[1]));
    const previousOffset = plot.scrollLeft;
    const wasAtEnd = plot.scrollWidth - plot.clientWidth - plot.scrollLeft < 4;
    timeline = null;
    plot.style.removeProperty('--timeline-width');
    const hasReadings = results.some(([, values]) => values.length);
    chart.hidden = !hasReadings;
    if (!hasReadings) {
      status.textContent = results.some(([, , error]) => error)
        ? 'Could not load sensor history.' : 'No readings recorded in this range yet.';
      return;
    }
    const rangeLabel = days === 1 ? 'Today’s range' : days + '-day range';
    status.replaceChildren(...results.map(([metric, points, error]) => {
      const card = document.createElement('span');
      const heading = document.createElement('small');
      heading.textContent = rangeLabel;
      const reading = document.createElement('strong');
      const values = points.map(row => row[1]);
      reading.textContent = error || !values.length ? 'Unavailable'
        : Math.min(...values).toFixed(1) + '–' + Math.max(...values).toFixed(1) + labels[metric].unit;
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 24 24');
      icon.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', metric === 'temperature'
        ? 'M9 14.5V5a3 3 0 0 1 6 0v9.5a5 5 0 1 1-6 0ZM12 9v8m0 1a.8.8 0 1 0 0-1.6.8.8 0 0 0 0 1.6Z'
        : 'M12 2.5c2.4 3.8 6.5 8.3 6.5 12.5a6.5 6.5 0 0 1-13 0c0-4.2 4.1-8.7 6.5-12.5ZM9 15.5a3 3 0 0 0 3 3');
      icon.append(path);
      const copy = document.createElement('span');
      copy.append(reading, heading);
      card.setAttribute('role', 'group');
      card.setAttribute('aria-label', labels[metric].title);
      card.append(icon, copy);
      return card;
    }));
    const intervalHours = days === 7 ? 1 : days === 30 ? 6 : 0;
    const interval = intervalHours * 3600000;
    let chartSeries = series;
    exportButton.disabled = !rows.length;
    shareButton.disabled = !rows.length;
    if (intervalHours) {
      chartSeries = Object.fromEntries(Object.entries(series).map(([metric, values]) => {
        const buckets = new Map();
        for (const [timestamp, value] of values) {
          const start = Math.floor(Date.parse(timestamp) / interval) * interval;
          const bucket = buckets.get(start) ?? { sum: 0, count: 0 };
          bucket.sum += value;
          bucket.count++;
          buckets.set(start, bucket);
        }
        return [metric, Array.from(buckets, ([start, { sum, count }]) =>
          [new Date(start).toISOString(), sum / count])];
      }));
    }
    const from = since.getTime();
    const duration = Math.max(fiveMinutes, now.getTime() - from);
    const hoursVisible = days === 1 ? 4 : days === 7 ? 24 : 168;
    const windowSize = Math.min(hoursVisible * 3600000, duration);
    const bounds = Object.fromEntries(Object.entries(series).map(([metric, readings]) => {
      const values = readings.map(row => row[1]);
      return [metric, values.length ? [Math.min(...values), Math.max(...values)] : []];
    }));
    const means = Object.fromEntries(Object.entries(series).map(([metric, readings]) =>
      [metric, readings.length ? readings.reduce((sum, row) => sum + row[1], 0) / readings.length : null]));
    timeline = {
      from, to: from + duration, windowSize, series: chartSeries, bounds, means,
      gap: interval ? interval * 1.5 : maxGap,
    };
    plot.style.setProperty('--timeline-width', (duration / windowSize * 100) + '%');
    plot.scrollLeft = !background || wasAtEnd ? plot.scrollWidth : previousOffset;
    drawWindow();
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
    const groups = new Map();
    for (const [metric, bucket, value, measured] of rows) {
      const key = new Date(bucket).toISOString();
      const samples = groups.get(key) ?? {};
      samples[metric] = [value, new Date(measured).toISOString()];
      groups.set(key, samples);
    }
    const csv = ['interval_start_utc,temperature_c,temperature_measured_at_utc,humidity_rh_pct,humidity_measured_at_utc',
      ...Array.from(groups, ([bucket, samples]) =>
        [bucket, ...(samples.temperature ?? ['', '']), ...(samples.humidity ?? ['', ''])].join(','))].join('\r\n');
    const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '-');
    return { name: `${zone}-sensor-history-${stamp}Z.csv`, csv };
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
      exportStatus.textContent = error.name === 'AbortError' ? 'Share canceled.' : 'Could not open sharing. Try Export CSV.';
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
    refresh(getReadings) {
      if (!dialog.open) return;
      const readings = getReadings(zone);
      renderReadings(readings);
      const latest = historyReadingKey(readings);
      if (latest && latest !== readingKey) {
        readingKey = latest;
        maxGap = readings.interval * 1.5;
        load(true);
      }
    },
    open(chamber, readings, ranges) {
      readingKey = historyReadingKey(readings);
      maxGap = (readings?.interval ?? fiveMinutes) * 1.5;
      zone = chamber;
      days = 7;
      chamberRanges = ranges;
      renderReadings(readings);
      chart.hidden = true;
      field('sensor-history-targets').replaceChildren();
      for (const button of controls) button.setAttribute('aria-pressed', String(button.dataset.historyDays === '7'));
      field('sensor-history-title').textContent = 'Chamber conditions';
      dialog.showModal();
      load();
    },
    close() { dialog.close(); },
  };
}
