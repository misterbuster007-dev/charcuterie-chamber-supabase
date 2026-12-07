import { currentBaselineLog, getCutEqRests, parseIsoDateOnly } from './curingMath.js?v=inspector-polish';

const day = 86400000;
const dateValue = value => parseIsoDateOnly(value)?.getTime();
const shortDate = time => new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const weight = value => Number(value.toFixed(1)) + ' g';

export function renderCutProgress(chart, history, cut, metrics, showTarget) {
  const startWeight = Number(cut.start_weight_g);
  const baselineLog = currentBaselineLog(cut, cut.logs);
  const logged = (cut.logs ?? []).map(log => ({
    time: dateValue(log.logged_date), value: log === baselineLog && startWeight > 0 ? startWeight : Number(log.weight_g), log,
  })).filter(point => Number.isFinite(point.time) && point.value > 0).sort((a, b) => a.time - b.time);
  const baseline = dateValue(cut.chamber_start_date);
  const restEvents = getCutEqRests(cut);
  const rests = restEvents.map((rest, index) => ({
    index,
    start: dateValue(rest.started), end: dateValue(rest.returned || rest.scheduled), value: logged.findLast(point => point.time <= dateValue(rest.started) && point.time >= (baseline ?? -Infinity))?.value || startWeight || Number(rest.weight),
    returned: Boolean(rest.returned),
  })).filter(rest => Number.isFinite(rest.start) && Number.isFinite(rest.end) && rest.end >= rest.start && rest.value > 0);
  const baselineIndex = baselineLog ? logged.findIndex(point => point.log === baselineLog) : -1;
  const graphLogs = baselineIndex >= 0 ? logged.slice(baselineIndex)
    : Number.isFinite(baseline) ? logged.filter(point => point.time >= baseline) : logged;
  const graphRests = Number.isFinite(baseline) ? rests.filter(rest => rest.start >= baseline) : rests;
  if (Number.isFinite(baseline) && startWeight > 0 && !baselineLog) {
    graphLogs.unshift({ time: baseline, value: startWeight });
  }
  const showChart = showTarget && graphLogs.length > 0;
  chart.hidden = !showChart;
  if (showChart) drawChart(chart, graphLogs, graphRests, metrics, cut.status !== 'completed');

  const strip = document.createElement('div');
  strip.className = 'cut-log-strip';
  strip.setAttribute('aria-label', 'Cut history, scroll horizontally');
  strip.tabIndex = 0;
  const events = logged.map(point => ({ ...point, date: shortDate(point.time), description: weight(point.value) }));
  if (Number.isFinite(baseline) && startWeight > 0 && !baselineLog) events.push({ time: baseline, date: shortDate(baseline), description: weight(startWeight), isBaseline: true });
  for (const rest of rests) {
    const restIndex = rest.returned ? rest.index : undefined;
    events.push({ time: rest.start, date: shortDate(rest.start), description: 'Entered mid-cure EQ', restIndex });
    events.push({ time: rest.end, date: shortDate(rest.end), description: rest.returned ? 'Returned to curing' : 'Scheduled return', restIndex });
  }
  if (!showTarget && cut.zone === 'fridge') {
    for (const [value, description] of [[cut.start_date, 'Entered EQ'], [cut.ready_date, 'Scheduled next step']]) {
      const time = dateValue(value);
      if (Number.isFinite(time)) events.push({ time, date: shortDate(time), description });
    }
  }
  const fermentation = Date.parse(cut.last_fermentation_started_at);
  if (cut.zone === 'curing' && Number.isFinite(fermentation) && Number.isFinite(baseline) && fermentation < baseline + day) {
    events.push({ time: fermentation, date: shortDate(fermentation), description: 'Entered fermentation' });
    events.push({ time: baseline, date: shortDate(baseline), description: 'Moved to Curing' });
  }
  events.sort((a, b) => a.time - b.time);
  const latestLog = logged.at(-1)?.log;
  for (const event of events) {
    const item = document.createElement(event.log || event.restIndex != null ? 'button' : 'div');
    item.className = event.isBaseline ? 'cut-log-event is-baseline' : 'cut-log-event';
    if (event.log) {
      item.type = 'button';
      item.dataset.logId = event.log.id;
      if (event.log === latestLog) item.classList.add('is-latest');
    }
    if (event.restIndex != null) {
      item.type = 'button';
      item.dataset.restIndex = event.restIndex;
    }
    const date = document.createElement('small');
    date.textContent = event.date;
    const label = document.createElement('strong');
    label.textContent = event.description;
    const marker = document.createElement('span');
    marker.className = 'cut-log-marker';
    marker.setAttribute('aria-hidden', 'true');
    const delta = document.createElement('small');
    if (event.isBaseline || (event.log === baselineLog && baselineLog)) delta.textContent = 'Start';
    else if (event.log && startWeight > 0 && event.time >= (baseline ?? -Infinity)) {
      const change = event.value - startWeight;
      delta.textContent = (change > 0 ? '+' : '') + weight(change) + ' · ' + ((startWeight - event.value) / startWeight * 100).toFixed(1) + '%';
    } else if (event.log) delta.textContent = 'Earlier stage';
    stackLoss(delta);
    item.append(date, label, marker, delta);
    strip.append(item);
  }
  if (!events.length) strip.textContent = 'No weight logs yet.';
  history.replaceChildren(strip);
  if (showTarget && metrics.targetWeight > 0) {
    const target = document.createElement('div');
    target.className = 'cut-log-target';
    const title = document.createElement('small');
    title.textContent = 'Target';
    const marker = document.createElement('span');
    marker.className = 'cut-log-marker';
    marker.setAttribute('aria-hidden', 'true');
    const value = document.createElement('strong');
    value.textContent = weight(metrics.targetWeight);
    const loss = document.createElement('small');
    loss.textContent = (startWeight > 0 ? weight(metrics.targetWeight - startWeight) + ' · ' : '') + metrics.targetLossPct + '%';
    if (metrics.lossMin !== metrics.lossMax) target.title = 'Midpoint of ' + metrics.lossMin + '–' + metrics.lossMax + '% target range';
    stackLoss(loss);
    target.append(title, value, marker, loss);
    history.append(target);
  }
  requestAnimationFrame(() => { strip.scrollLeft = strip.scrollWidth; });
}

function stackLoss(element) {
  const values = element.textContent.split(' · ');
  if (values.length !== 2) return;
  element.replaceChildren(...values.map(value => {
    const line = document.createElement('span');
    line.textContent = value;
    return line;
  }));
}

export function renderStageTimer(chart, { title, start, end, startLabel, endLabel, dateOnly = false }) {
  chart.hidden = false;
  const valid = start instanceof Date && end instanceof Date && end >= start;
  const progress = valid ? Math.max(0, Math.min(1, (Date.now() - start) / Math.max(day / 1440, end - start))) : 0;
  const nowX = 25 + progress * 310;
  const fmt = date => valid ? date.toLocaleString(undefined, dateOnly
    ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  chart.innerHTML = `<h3>${title}</h3>
    <svg viewBox="0 0 360 68" role="img" aria-label="Timer progress ${Math.round(progress * 100)} percent">
      <path class="cut-chart-grid" d="M25 42H335 M25 29V53 M102.5 29V53 M180 29V53 M257.5 29V53 M335 29V53"/>
      <path class="cut-chart-actual" d="M25 42H${nowX}"/>
      <circle class="cut-chart-point" cx="${nowX}" cy="42" r="5"/>
      ${valid ? `<text x="${nowX}" y="22" text-anchor="middle">${progress === 1 ? 'Due' : 'Now'}</text>` : ''}
    </svg>
    <div class="inspector-timer-dates"><div><small>${startLabel}</small><strong>${fmt(start)}</strong></div><div><small>${endLabel}</small><strong>${fmt(end)}</strong></div></div>`;
}

function drawChart(container, logged, rests, metrics, showForecast) {
  const latest = logged.at(-1);
  const lastRest = rests.at(-1);
  const origin = lastRest && lastRest.end >= latest.time
    ? { time: lastRest.end, value: lastRest.value } : latest;
  const finish = showForecast && metrics.remainingGrams > 0 ? metrics.estFinishDate?.getTime() : null;
  const firstTime = Math.min(logged[0].time, ...rests.map(rest => rest.start));
  const lastTime = Math.max(firstTime + day, latest.time, finish || 0, ...rests.map(rest => rest.end));
  const span = lastTime - firstTime;
  const from = firstTime - span * .04;
  const to = lastTime + span * .07;
  const weights = logged.map(point => point.value).concat(metrics.targetWeight, rests.map(rest => rest.value));
  const min = Math.min(...weights);
  const max = Math.max(...weights);
  const ideal = Math.max(10, (max - min) / 3);
  const magnitude = 10 ** Math.floor(Math.log10(ideal));
  const step = ([1, 2, 2.5, 5, 10].find(size => size * magnitude >= ideal)) * magnitude;
  const low = Math.floor((min - Math.max(step * .7, (max - min) * .27)) / step) * step;
  const high = Math.ceil((max + step * .35) / step) * step;
  const x = time => 52 + (time - from) / (to - from) * 295;
  const y = value => 175 - (value - low) / (high - low) * 163;
  let actual = '';
  for (const [index, point] of logged.entries()) {
    const previous = logged[index - 1];
    const acrossRest = previous && rests.some(rest => rest.start < rest.end && previous.time <= rest.start && point.time >= rest.end);
    actual += (previous && !acrossRest ? ' L' : ' M') + x(point.time) + ' ' + y(point.value);
  }
  const grid = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => {
    const value = high - i * step;
    return `<path class="cut-chart-grid" d="M52 ${y(value)}H347"/><text x="46" y="${y(value) + 4}" text-anchor="end">${value >= 0 ? Math.round(value).toLocaleString() + ' g' : ''}</text>`;
  }).join('');
  const pauses = rests.map(rest => `<rect class="cut-chart-rest-band" x="${x(rest.start)}" y="12" width="${Math.max(1, x(rest.end) - x(rest.start))}" height="163"/>${x(rest.end) - x(rest.start) >= 55 ? `<text class="cut-chart-eq-label" x="${(x(rest.start) + x(rest.end)) / 2}" y="38" text-anchor="middle">EQ rest</text>` : ''}
    <path class="cut-chart-rest" d="M${x(rest.start)} ${y(rest.value)}H${x(rest.end)}"/><circle class="cut-chart-return" cx="${x(rest.end)}" cy="${y(rest.value)}" r="4"><title>${rest.returned ? 'Returned' : 'Scheduled return'} · ${shortDate(rest.end)}</title></circle>`).join('');
  const forecast = finish > origin.time ? `<path class="cut-chart-forecast" d="M${x(origin.time)} ${y(origin.value)}L${x(finish)} ${y(metrics.targetWeight)}"/>` : '';
  const ticks = Array.from({ length: Math.min(5, Math.max(2, Math.floor((to - from) / day) + 1)) }, (_, i) => i);
  const dates = ticks.map((_, i) => {
    const time = firstTime + span * i / (ticks.length - 1);
    const anchor = i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle';
    return `<path class="cut-chart-grid" d="M${x(time)} 12V175"/><text x="${x(time)}" y="194" text-anchor="${anchor}">${shortDate(time)}</text>`;
  }).join('');
  const first = logged[0];
  const callouts = [
    { time: first.time, value: first.value, label: shortDate(first.time), kind: 'start' },
    ...(latest === first ? [] : [{ time: latest.time, value: latest.value, label: shortDate(latest.time), kind: 'latest' }]),
    { time: finish > origin.time ? finish : null, value: metrics.targetWeight,
      label: finish > origin.time ? 'Target · ' + shortDate(finish) : 'Target', kind: 'target' },
  ];
  const placed = [];
  const labels = [callouts.at(-1), ...callouts.slice(0, -1)].map(point => {
    const px = point.time == null ? 340 : x(point.time);
    const py = y(point.value);
    const width = point.kind === 'target' ? 85 : 63;
    const clampX = position => Math.max(53, Math.min(346 - width, position));
    const makesRoom = ({ left, top }) => callouts.every(other => {
      if (other.time == null || other === point) return true;
      const ox = x(other.time), oy = y(other.value);
      return ox < left - 3 || ox > left + width + 3 || oy < top - 3 || oy > top + 31;
    });
    const fits = ({ left, top }) => top >= 13 && top <= 143 && makesRoom({ left, top }) && placed.every(other =>
      left + width + 3 <= other.left || other.left + other.width + 3 <= left ||
      top + 32 <= other.top || other.top + 32 <= top);
    const options = [py - 34, py + 7, py - 14, py + 40, py - 65].flatMap(top =>
      [px + 6, px + 26, px + width + 8, px - width - 6, px - width / 2].map(position => ({ left: clampX(position), top })));
    const freeSlots = Array.from({ length: 4 }, (_, i) => 25 + i * 31).flatMap(top =>
      [53, 346 - width].map(left => ({ left, top })));
    const spot = point.kind === 'target'
      ? { left: clampX(px - width - 6), top: py + 7 }
      : [...options, ...freeSlots].filter(fits).sort((a, b) => distance(a) - distance(b))[0];
    function distance({ left, top }) {
      const endX = Math.max(left, Math.min(left + width, px));
      const endY = Math.max(top, Math.min(top + 28, py));
      const crosses = placed.some(other => [0.2, 0.4, 0.6, 0.8].some(ratio => {
        const xx = px + (endX - px) * ratio;
        const yy = py + (endY - py) * ratio;
        return xx >= other.left && xx <= other.left + other.width && yy >= other.top && yy <= other.top + 28;
      }));
      if (crosses) return 1000 + Math.hypot(endX - px, endY - py);
      return Math.hypot(px - Math.max(left, Math.min(left + width, px)), py - Math.max(top, Math.min(top + 28, py)));
    }
    if (!spot) return '';
    placed.push({ ...spot, width });
    return `<g class="cut-chart-callout cut-chart-callout--${point.kind}">
      ${point.time != null ? `<path class="cut-chart-leader" d="M${px} ${py}L${Math.max(spot.left, Math.min(spot.left + width, px))} ${Math.max(spot.top, Math.min(spot.top + 28, py))}"/>
      <circle cx="${px}" cy="${py}" r="4"/>` : ''}
      <rect x="${spot.left}" y="${spot.top}" width="${width}" height="28" rx="5"/>
      <text x="${spot.left + width / 2}" y="${spot.top + 11}" text-anchor="middle">${weight(point.value)}</text>
      <text x="${spot.left + width / 2}" y="${spot.top + 23}" text-anchor="middle">${point.label}</text>
    </g>`;
  }).join('');
  container.innerHTML = `<h3>Weight history</h3><svg viewBox="0 0 360 212" role="img" aria-label="Weight in grams, with target and available EQ rests and forecast">
    ${grid}${pauses}<path class="cut-chart-target" d="M52 ${y(metrics.targetWeight)}H347"/>
    <path class="cut-chart-actual" d="${actual}"/>${forecast}
    ${logged.map(point => `<circle class="cut-chart-point" cx="${x(point.time)}" cy="${y(point.value)}" r="3"><title>${shortDate(point.time)}: ${weight(point.value)}</title></circle>`).join('')}
    ${dates}${labels}
  </svg>`;
}
