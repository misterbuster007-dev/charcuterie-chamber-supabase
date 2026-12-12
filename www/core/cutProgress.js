import { currentBaselineLog, getCutEqRests, parseIsoDateOnly } from './curingMath.js?v=inspector-polish';

const day = 86400000;
const dateValue = value => parseIsoDateOnly(value)?.getTime();
const shortDate = time => new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const weight = value => Number(value.toFixed(1)) + ' g';

export function renderCutProgress(chart, history, cut, metrics, showTarget, fermentation) {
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
  const graphLogs = [...logged];
  if ((cut.eq_only || fermentation?.eq) && !graphLogs.length && Number(cut.green_weight_g) > 0) {
    const time = dateValue(cut.start_date);
    if (Number.isFinite(time)) graphLogs.push({ time, value: Number(cut.green_weight_g) });
  }
  if (Number.isFinite(baseline) && startWeight > 0 && !baselineLog) {
    graphLogs.push({ time: baseline, value: startWeight });
    graphLogs.sort((a, b) => a.time - b.time);
  }
  if (fermentation && !fermentation.eq && graphLogs.length && baselineIndex <= 0) {
    const stageStart = fermentation.start.getTime();
    graphLogs[0] = { ...graphLogs[0], time: stageStart };
    for (let index = 1; index < graphLogs.length; index++) {
      graphLogs[index] = { ...graphLogs[index], time: Math.max(stageStart, graphLogs[index].time) };
    }
  }
  const showChart = showTarget && graphLogs.length > 0;
  chart.hidden = !showChart;
  if (showChart) drawChart(chart, graphLogs, rests, metrics, cut.status !== 'completed', fermentation, !cut.eq_only);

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
  const fermentationStart = Date.parse(cut.last_fermentation_started_at);
  if (cut.zone === 'curing' && Number.isFinite(fermentationStart) && Number.isFinite(baseline) && fermentationStart < baseline + day) {
    events.push({ time: fermentationStart, date: shortDate(fermentationStart), description: 'Entered fermentation' });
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
  if (showTarget && !cut.eq_only && metrics.targetWeight > 0) {
    const target = document.createElement('div');
    target.className = 'cut-log-target';
    const title = document.createElement('small');
    title.textContent = fermentation ? 'Planned target' : 'Target';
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
  const nowY = 22 + progress * 54;
  const fmt = date => valid ? date.toLocaleString(undefined, dateOnly
    ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  chart.innerHTML = `<h3>${title}</h3>
    <svg viewBox="0 0 360 96" role="img" aria-label="Timer progress ${Math.round(progress * 100)} percent">
      <path class="cut-chart-grid" d="M25 22H335 M25 49H335 M25 76H335 M25 22V76 M102.5 22V76 M180 22V76 M257.5 22V76 M335 22V76"/>
      ${valid ? `<path class="cut-chart-forecast" d="M${nowX} ${nowY}L335 76"/>
      <path class="cut-chart-actual" d="M25 22L${nowX} ${nowY}"/>
      <circle class="cut-chart-point" cx="${nowX}" cy="${nowY}" r="5"/>
      <text x="${nowX}" y="${nowY - 9}" text-anchor="middle">${progress === 1 ? 'Due' : 'Now'}</text>` : ''}
    </svg>
    <div class="inspector-timer-dates"><div><small>${startLabel}</small><strong>${fmt(start)}</strong></div><div><small>${endLabel}</small><strong>${fmt(end)}</strong></div></div>`;
}

function drawChart(container, logged, rests, metrics, showForecast, fermentation, hasTarget) {
  const latest = logged.at(-1);
  const lastRest = rests.at(-1);
  const origin = lastRest && lastRest.end >= latest.time
    ? { time: lastRest.end, value: lastRest.value } : latest;
  const stageStart = fermentation?.start?.getTime();
  const stageEnd = fermentation?.end?.getTime();
  const hasStage = Number.isFinite(stageStart) && stageEnd > stageStart;
  const finish = hasTarget && !hasStage && showForecast && metrics.remainingGrams > 0 ? metrics.estFinishDate?.getTime() : null;
  const firstTime = Math.min(logged[0].time, hasStage ? stageStart : Infinity, ...rests.map(rest => rest.start));
  const lastTime = Math.max(firstTime + day, latest.time, finish || 0,
    hasStage ? stageEnd + (hasTarget ? (stageEnd - stageStart) * .65 : 0) : 0, ...rests.map(rest => rest.end));
  const span = lastTime - firstTime;
  const from = firstTime - span * .04;
  const to = lastTime + span * .07;
  const weights = logged.map(point => point.value).concat(hasTarget ? [metrics.targetWeight] : [], rests.map(rest => rest.value));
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
  const stageWeight = logged.findLast(point => point.time <= stageStart)?.value ?? logged[0].value;
  const stage = hasStage ? `<path class="cut-chart-fermentation ${fermentation.eq ? 'cut-chart-eq-stage' : ''}" d="M${x(stageStart)} ${y(stageWeight)}H${x(stageEnd)}"/>
    ${hasTarget ? `<path class="cut-chart-provisional cut-chart-forecast" d="M${x(stageEnd)} ${y(stageWeight)}L340 ${y(metrics.targetWeight)}"/>` : ''}
    <circle class="cut-chart-fermentation-check ${fermentation.eq ? 'cut-chart-eq-stage' : ''}" cx="${x(stageEnd)}" cy="${y(stageWeight)}" r="4"><title>${fermentation.eq ? 'EQ ready' : 'Check due'} · ${new Date(stageEnd).toLocaleString()}</title></circle>` : '';
  const dateSpan = hasStage ? stageEnd - firstTime : span;
  const tickCount = Math.min(hasStage ? 3 : 5, Math.max(2, Math.floor(dateSpan / day) + 1));
  const dates = Array.from({ length: tickCount }, (_, i) => {
    const time = firstTime + dateSpan * i / (tickCount - 1);
    const anchor = hasStage ? 'middle' : i === 0 ? 'start' : i === tickCount - 1 ? 'end' : 'middle';
    const tickLabel = hasStage && stageEnd - stageStart < day
      ? new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : shortDate(time);
    return `<path class="cut-chart-grid" d="M${x(time)} 12V175"/><text x="${x(time)}" y="194" text-anchor="${anchor}">${tickLabel}</text>`;
  }).join('');
  const first = logged[0];
  const callouts = [
    { time: first.time, value: first.value, label: shortDate(first.time), kind: 'start' },
    ...(latest === first ? [] : [{ time: latest.time, value: latest.value, label: shortDate(latest.time), kind: 'latest' }]),
    ...(hasTarget ? [{ time: finish > origin.time ? finish : null, value: metrics.targetWeight,
      label: hasStage ? 'Planned target' : 'Target', date: finish > origin.time ? shortDate(finish) : '', kind: 'target' }] : []),
  ];
  const placed = [];
  const labels = [callouts.at(-1), ...callouts.slice(0, -1)].map(point => {
    const px = point.time == null ? 340 : x(point.time);
    const py = y(point.value);
    const width = point.kind === 'target' ? 73 : 63;
    const clampX = position => Math.max(53, Math.min(346 - width, position));
    const makesRoom = ({ left, top }) => callouts.every(other => {
      if (other.time == null || other === point) return true;
      const ox = x(other.time), oy = y(other.value);
      return ox < left - 3 || ox > left + width + 3 || oy < top - 3 || oy > top + 31;
    });
    const fits = ({ left, top }) => top >= 13 && top <= 143 && makesRoom({ left, top })
      && Math.hypot(
        px - Math.max(left + 8, Math.min(left + width - 8, px)),
        py - (top < py ? top + 33 : top - 5)
      ) >= 10 && placed.every(other =>
      left + width + 3 <= other.left || other.left + other.width + 3 <= left ||
      top + 32 <= other.top || other.top + 32 <= top);
    const options = (point.kind === 'start' ? [py - 42, py + 16, py - 65] : [py + 16, py - 42, py + 40]).flatMap(top =>
      [px + 6, px + 26, px + width + 8, px - width - 6, px - width / 2].map(position => ({ left: clampX(position), top })));
    const freeSlots = Array.from({ length: 4 }, (_, i) => 25 + i * 31).flatMap(top =>
      [53, 346 - width].map(left => ({ left, top })));
    const spot = point.kind === 'target'
      ? { left: clampX(px - width - 10), top: Math.min(147, py + 8) }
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
      const wrongSide = point.kind === 'start' ? top + 28 > py : top < py;
      return (wrongSide ? 100 : 0) + Math.hypot(endX - px, endY - py);
    }
    if (!spot) return '';
    placed.push({ ...spot, width });
    const target = point.kind === 'target';
    const tipX = Math.max(spot.left + 8, Math.min(spot.left + width - 8, px));
    const edgeY = spot.top < py ? spot.top + 28 : spot.top;
    const tipY = edgeY + (spot.top < py ? 5 : -5);
    return `<g class="cut-chart-callout cut-chart-callout--${point.kind}">
      ${target ? `<circle class="cut-chart-target-point" cx="${px}" cy="${py}" r="4"/>`
        : `<path class="cut-chart-leader" d="M${px} ${py}L${tipX} ${tipY}"/>`}
      <rect x="${spot.left}" y="${spot.top}" width="${width}" height="${point.kind === 'target' ? 39 : 28}" rx="5"/>
      ${target ? '' : `<path class="cut-chart-bubble-tail" d="M${tipX - 4} ${edgeY}L${tipX} ${tipY}L${tipX + 4} ${edgeY}"/>`}
      <text x="${spot.left + width / 2}" y="${spot.top + 11}" text-anchor="middle">${weight(point.value)}</text>
      <text x="${spot.left + width / 2}" y="${spot.top + 23}" text-anchor="middle">${point.label}</text>
      ${point.kind === 'target' ? `<text x="${spot.left + width / 2}" y="${spot.top + 34}" text-anchor="middle">${point.date || metrics.targetLossPct + '% loss'}</text>` : ''}
    </g>`;
  }).join('');
  container.innerHTML = `<h3>${hasStage ? fermentation.eq ? 'EQ schedule' : 'Fermentation &amp; weight target' : 'Weight history'}</h3><svg viewBox="0 0 360 212" role="img" aria-label="Weight history and scheduled stages">
    ${grid}${pauses}${hasTarget ? `<path class="cut-chart-target" d="M52 ${y(metrics.targetWeight)}H347"/>` : ''}
    ${stage}<path class="cut-chart-actual" d="${actual}"/>${forecast}
    ${dates}${labels}
    ${logged.map((point, index) => `<circle class="cut-chart-point cut-chart-weigh-point ${index === 0 ? 'is-start' : point === latest ? 'is-current' : 'is-intermediate'}" cx="${x(point.time)}" cy="${y(point.value)}" r="${index === 0 ? 4 : point === latest ? 5 : 2.5}"><title>${shortDate(point.time)}: ${weight(point.value)}</title></circle>`).join('')}
  </svg>`;
}
