import { getCutEqRests, isInitialWeightLog, parseIsoDateOnly } from './curingMath.js?v=eq-edit-dates';

const day = 86400000;
const dateValue = value => parseIsoDateOnly(value)?.getTime();
const shortDate = time => new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const weight = value => Number(value.toFixed(1)) + ' g';

export function renderCutProgress(chart, history, cut, metrics, showTarget) {
  const logged = (cut.logs ?? []).map(log => ({
    time: dateValue(log.logged_date), value: Number(log.weight_g), log,
  })).filter(point => Number.isFinite(point.time) && point.value > 0).sort((a, b) => a.time - b.time);
  const restEvents = getCutEqRests(cut);
  const rests = restEvents.map(rest => ({
    start: dateValue(rest.started), end: dateValue(rest.returned || rest.scheduled), value: Number(rest.weight),
    returned: Boolean(rest.returned),
  })).filter(rest => Number.isFinite(rest.start) && Number.isFinite(rest.end) && rest.end >= rest.start && rest.value > 0);
  const baseline = dateValue(cut.chamber_start_date);
  const graphLogs = Number.isFinite(baseline) ? logged.filter(point => point.time >= baseline) : logged;
  const graphRests = Number.isFinite(baseline) ? rests.filter(rest => rest.start >= baseline) : rests;
  const showChart = showTarget && graphLogs.length > 0;
  chart.hidden = !showChart;
  if (showChart) drawChart(chart, graphLogs, graphRests, metrics, cut.status !== 'completed');

  const strip = document.createElement('div');
  strip.className = 'cut-log-strip';
  strip.setAttribute('aria-label', 'Cut history, scroll horizontally');
  strip.tabIndex = 0;
  const events = logged.map(point => ({ ...point, date: shortDate(point.time), description: weight(point.value) }));
  for (const rest of rests) {
    events.push({ time: rest.start, date: shortDate(rest.start), description: 'Entered mid-cure EQ' });
    events.push({ time: rest.end, date: shortDate(rest.end), description: rest.returned ? 'Returned to curing' : 'Scheduled return' });
  }
  events.sort((a, b) => a.time - b.time);
  for (const event of events) {
    const item = document.createElement(event.log ? 'details' : 'div');
    item.className = 'cut-log-event';
    const heading = document.createElement(event.log ? 'summary' : 'span');
    const date = document.createElement('small');
    date.textContent = event.date;
    const label = document.createElement('strong');
    label.textContent = event.description;
    heading.append(date, label);
    item.append(heading);
    if (event.log) {
      const initial = isInitialWeightLog(event.log);
      const note = document.createElement('small');
      note.textContent = initial ? 'Starting weight' : event.log.note || '';
      if (note.textContent) item.append(note);
      if (!initial) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'mini-btn';
        remove.textContent = 'Delete log';
        remove.dataset.delLogId = event.log.id;
        remove.dataset.cutId = cut.id;
        item.append(remove);
      }
    }
    strip.append(item);
  }
  if (!events.length) strip.textContent = 'No weight logs yet.';
  history.replaceChildren(strip);
  if (showTarget && metrics.targetWeight > 0) {
    const target = document.createElement('div');
    target.className = 'cut-log-target';
    target.textContent = 'Target';
    const value = document.createElement('strong');
    value.textContent = weight(metrics.targetWeight);
    const loss = document.createElement('small');
    loss.textContent = metrics.targetLossPct + '% loss';
    target.append(value, loss);
    history.append(target);
  }
  strip.scrollLeft = strip.scrollWidth;
}

function drawChart(container, logged, rests, metrics, showForecast) {
  const latest = logged.at(-1);
  const lastRest = rests.at(-1);
  const origin = lastRest && lastRest.end >= latest.time
    ? { time: lastRest.end, value: lastRest.value } : latest;
  const finish = showForecast && metrics.remainingGrams > 0 ? metrics.estFinishDate?.getTime() : null;
  const from = Math.min(logged[0].time, ...rests.map(rest => rest.start));
  const to = Math.max(from + day, latest.time, finish || 0, ...rests.map(rest => rest.end));
  const weights = logged.map(point => point.value).concat(metrics.targetWeight, rests.map(rest => rest.value));
  const min = Math.min(...weights);
  const max = Math.max(...weights);
  const padding = Math.max(10, (max - min) * 0.16);
  const low = Math.max(0, Math.floor(min - padding));
  const high = Math.ceil(max + padding);
  const x = time => 52 + (time - from) / (to - from) * 295;
  const y = value => 150 - (value - low) / (high - low) * 126;
  let actual = '';
  for (const [index, point] of logged.entries()) {
    const previous = logged[index - 1];
    const acrossRest = previous && rests.some(rest => previous.time <= rest.start && point.time >= rest.end);
    actual += (previous && !acrossRest ? ' L' : ' M') + x(point.time) + ' ' + y(point.value);
  }
  const grid = Array.from({ length: 5 }, (_, i) => {
    const value = high - (high - low) * i / 4;
    return `<path class="cut-chart-grid" d="M52 ${y(value)}H347"/><text x="46" y="${y(value) + 4}" text-anchor="end">${Math.round(value).toLocaleString()} g</text>`;
  }).join('');
  const pauses = rests.map(rest => `<rect class="cut-chart-rest-band" x="${x(rest.start)}" y="24" width="${Math.max(1, x(rest.end) - x(rest.start))}" height="126"/>${x(rest.end) - x(rest.start) >= 55 ? `<text class="cut-chart-eq-label" x="${(x(rest.start) + x(rest.end)) / 2}" y="38" text-anchor="middle">EQ rest</text>` : ''}
    <path class="cut-chart-rest" d="M${x(rest.start)} ${y(rest.value)}H${x(rest.end)}"/><circle class="cut-chart-return" cx="${x(rest.end)}" cy="${y(rest.value)}" r="4"><title>${rest.returned ? 'Returned' : 'Scheduled return'} · ${shortDate(rest.end)}</title></circle>`).join('');
  const forecast = finish > origin.time ? `<path class="cut-chart-forecast" d="M${x(origin.time)} ${y(origin.value)}L${x(finish)} ${y(metrics.targetWeight)}"/>` : '';
  const ticks = Array.from({ length: Math.min(5, Math.max(2, Math.floor((to - from) / day) + 1)) }, (_, i) => i);
  const dates = ticks.map((_, i) => {
    const time = from + (to - from) * i / (ticks.length - 1);
    const anchor = i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle';
    return `<path class="cut-chart-grid" d="M${x(time)} 24V150"/><text x="${x(time)}" y="169" text-anchor="${anchor}">${shortDate(time)}</text>`;
  }).join('');
  const first = logged[0];
  const callouts = [
    { time: first.time, value: first.value, label: shortDate(first.time), kind: 'start' },
    ...(latest === first ? [] : [{ time: latest.time, value: latest.value, label: shortDate(latest.time), kind: 'latest' }]),
    { time: finish > origin.time ? finish : to, value: metrics.targetWeight,
      label: finish > origin.time ? 'Target · ' + shortDate(finish) : 'Target', kind: 'target' },
  ];
  const placed = [];
  const labels = callouts.map(point => {
    const px = x(point.time);
    const py = y(point.value);
    const width = point.kind === 'target' ? 85 : 63;
    const clampX = position => Math.max(53, Math.min(346 - width, position));
    const fits = ({ left, top }) => top >= 25 && top <= 119 && placed.every(other =>
      left + width + 3 <= other.left || other.left + other.width + 3 <= left ||
      top + 32 <= other.top || other.top + 32 <= top);
    const options = [py - 34, py + 7, py - 65].flatMap(top =>
      [px + 6, px - width - 6, px - width / 2].map(position => ({ left: clampX(position), top })));
    const freeSlots = Array.from({ length: 4 }, (_, i) => 25 + i * 31).flatMap(top =>
      [53, 346 - width].map(left => ({ left, top })));
    const spot = options.find(fits) ?? freeSlots.find(fits) ?? { left: clampX(px - width / 2), top: 119 };
    placed.push({ ...spot, width });
    return `<g class="cut-chart-callout cut-chart-callout--${point.kind}">
      <circle cx="${px}" cy="${py}" r="4"/>
      <rect x="${spot.left}" y="${spot.top}" width="${width}" height="28" rx="5"/>
      <text x="${spot.left + width / 2}" y="${spot.top + 11}" text-anchor="middle">${weight(point.value)}</text>
      <text x="${spot.left + width / 2}" y="${spot.top + 23}" text-anchor="middle">${point.label}</text>
    </g>`;
  }).join('');
  container.innerHTML = `<h3>Weight history</h3><svg viewBox="0 0 360 177" role="img" aria-label="Weight in grams, with target and available EQ rests and forecast">
    ${grid}${pauses}<path class="cut-chart-target" d="M52 ${y(metrics.targetWeight)}H347"/>
    <path class="cut-chart-actual" d="${actual}"/>${forecast}
    ${logged.map(point => `<circle class="cut-chart-point" cx="${x(point.time)}" cy="${y(point.value)}" r="3"><title>${shortDate(point.time)}: ${weight(point.value)}</title></circle>`).join('')}
    ${dates}${labels}
  </svg><div class="cut-chart-key"><span>Logged weight</span><span>Target ${weight(metrics.targetWeight)}</span>${pauses ? '<span>EQ rest</span>' : ''}${forecast ? '<span>Forecast</span>' : ''}</div>`;
}
