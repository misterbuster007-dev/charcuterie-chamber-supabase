import { currentBaselineLog, getCutEqRests, hasCuringBaseline, normalizeFridgeStatus, parseIsoDateOnly } from './curingMath.js?v=batch-post-cure';

const day = 86400000;
const markerScale = 1.3;
let weightChartMode = "weight";
let chartSequence = 0;
const dateValue = value => parseIsoDateOnly(value)?.getTime();
function stageDate(value) {
  if (!String(value ?? '').includes('T')) return dateValue(value);
  const timestamp = new Date(value);
  return Number.isFinite(timestamp.getTime())
    ? new Date(timestamp.getFullYear(), timestamp.getMonth(), timestamp.getDate()).getTime() : undefined;
}
const shortDate = time => new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const weight = value => Number(value.toFixed(1)) + ' g';

export function renderCutProgress(chart, history, cut, metrics, showTarget, fermentation) {
  const startWeight = Number(cut.start_weight_g);
  const baselineLog = currentBaselineLog(cut, cut.logs);
  const logged = (cut.logs ?? []).map(log => ({
    time: dateValue(log.logged_date), value: log === baselineLog && startWeight > 0 ? startWeight : Number(log.weight_g), log,
  })).filter(point => Number.isFinite(point.time) && point.value > 0).sort((a, b) => a.time - b.time);
  const baseline = dateValue(cut.chamber_start_date || (cut.zone === 'curing' ? cut.start_date : null));
  const savedStages = Array.isArray(cut.initial_stages) ? cut.initial_stages : [];
  const fermentationStart = stageDate(cut.last_fermentation_started_at);
  const legacyFermentation = !fermentation && !savedStages.length && Number.isFinite(baseline)
    && fermentationStart <= baseline
    ? [{ start: fermentationStart, end: baseline, weight: Number(cut.green_weight_g) || startWeight, eq: false, index: 'legacy-fermentation' }] : [];
  const prior = savedStages.map((stage, index) => ({
    start: stageDate(stage.started_at),
    end: stageDate(stage.ended_at),
    weight: Number(stage.weight_g),
    eq: stage.zone === 'fridge',
    index,
  })).filter(stage => stage.end >= stage.start).sort((a, b) => a.start - b.start);
  prior.push(...legacyFermentation);
  const restEvents = getCutEqRests(cut);
  const rests = restEvents.map((rest, index) => ({
    index,
    start: dateValue(rest.started), end: dateValue(rest.returned || rest.scheduled), value: logged.findLast(point => point.time <= dateValue(rest.started) && point.time >= (baseline ?? -Infinity))?.value || startWeight || Number(rest.weight),
    returned: Boolean(rest.returned),
  })).filter(rest => Number.isFinite(rest.start) && Number.isFinite(rest.end) && rest.end >= rest.start && rest.value > 0);
  const baselineIndex = baselineLog ? logged.findIndex(point => point.log === baselineLog) : -1;
  const hasFirstHang = !cut.eq_only && hasCuringBaseline(cut);
  const hangLogs = logged.slice(Math.max(0, baselineIndex))
    .filter(point => point.time >= baseline && point.log.note !== 'Initial fermentation weight');
  const graphLogs = hasFirstHang ? hangLogs.slice() : [...logged];
  if ((cut.eq_only || fermentation?.eq) && !graphLogs.length && Number(cut.green_weight_g) > 0) {
    const time = dateValue(cut.start_date);
    if (Number.isFinite(time)) graphLogs.push({ time, value: Number(cut.green_weight_g) });
  }
  if (Number.isFinite(baseline) && startWeight > 0 && !baselineLog) {
    graphLogs.push({ time: baseline, value: startWeight });
    graphLogs.sort((a, b) => a.time - b.time || Number(Boolean(a.log)) - Number(Boolean(b.log)));
  }
  if (fermentation && !fermentation.eq && !hasFirstHang && graphLogs.length && baselineIndex <= 0) {
    const stageStart = fermentation.start.getTime();
    graphLogs[0] = { ...graphLogs[0], time: stageStart };
    for (let index = 1; index < graphLogs.length; index++) {
      graphLogs[index] = { ...graphLogs[index], time: Math.max(stageStart, graphLogs[index].time) };
    }
  }
  const completed = cut.status === 'completed';
  const isPostCure = cut.zone === 'fridge' && normalizeFridgeStatus(cut.sheet_status) === 'Post-Cure EQ';
  const savedPostCure = cut.post_cure_eq;
  const postStart = stageDate(savedPostCure?.started_at || (isPostCure ? cut.start_date : null));
  const postEnd = stageDate(completed || !isPostCure
    ? savedPostCure?.completed_at || (isPostCure ? cut.completed_at : null)
    : cut.ready_date);
  const postWeight = Number(savedPostCure?.weight_g) || graphLogs.findLast(point => point.time <= postStart)?.value
    || Number(cut.current_weight_g);
  const postCure = Number.isFinite(postStart) && postEnd >= postStart && postWeight > 0
    ? { start: postStart, end: postEnd, weight: postWeight, completed: completed || !isPostCure } : null;
  const completedBeforeHang = completed && (cut.zone === 'fermentation' ||
    (cut.zone === 'fridge' && !Number.isFinite(baseline)));
  const chartPrior = hasFirstHang ? prior.map(stage => ({ ...stage, weight: startWeight })) : prior.filter(stage => stage.weight > 0);
  if (completedBeforeHang && !graphLogs.length && chartPrior.length) {
    graphLogs.push({ time: chartPrior[0].start, value: chartPrior[0].weight });
  }
  const hasTarget = !cut.eq_only && !completedBeforeHang && metrics.targetWeight > 0;
  const reached = hasTarget && !fermentation && metrics.lossPct >= metrics.lossMin;
  const firstReached = reached && graphLogs.find(point =>
    point.time >= (baseline ?? -Infinity) && point.value <= startWeight * (1 - metrics.lossMin / 100));
  const showChart = showTarget && graphLogs.length > 0;
  chart.hidden = !showChart;
  const completedOn = completed ? stageDate(cut.completed_at) : null;
  if (showChart) drawChart(chart, graphLogs, rests, metrics, fermentation, hasTarget, chartPrior,
    reached ? firstReached?.time ?? graphLogs.at(-1).time : null, completed, completedOn, hasFirstHang, postCure, isPostCure, startWeight);

  const strip = document.createElement('div');
  strip.className = 'cut-log-strip';
  strip.setAttribute('aria-label', 'Cut history, scroll horizontally');
  strip.tabIndex = 0;
  const historyLogs = hasFirstHang ? hangLogs : logged;
  const events = historyLogs.map(point => ({ ...point, date: shortDate(point.time), description: weight(point.value) }));
  if (Number.isFinite(baseline) && startWeight > 0 && !baselineLog) events.push({ time: baseline, date: shortDate(baseline), description: weight(startWeight), isBaseline: true });
  for (const rest of rests) {
    const restIndex = rest.index;
    events.push({ time: rest.start, date: shortDate(rest.start), description: 'Entered mid-cure EQ', restIndex });
    events.push({ time: rest.end, date: shortDate(rest.end), description: rest.returned ? 'Returned to curing' : 'Scheduled return', restIndex, curing: rest.returned });
  }
  if (postCure) {
    events.push({ time: postCure.start, date: shortDate(postCure.start), description: 'Entered Post-cure EQ' });
    events.push({ time: postCure.end, date: shortDate(postCure.end), description: postCure.completed ? 'Completed Post-cure EQ' : 'Post-cure EQ due' });
  }
  if (!showTarget && cut.zone === 'fridge') {
    for (const [value, description] of [[cut.start_date, 'Entered EQ'], [cut.ready_date, 'Scheduled next step']]) {
      const time = dateValue(value);
      if (Number.isFinite(time)) events.push({ time, date: shortDate(time), description });
    }
  }
  for (const stage of prior) {
    events.push({ time: stage.start, date: shortDate(stage.start), description: stage.eq ? 'Entered EQ' : 'Entered fermentation',
      fermentation: !stage.eq, order: -2, initialStageIndex: stage.index });
  }
  if (prior.length && hasFirstHang && prior.at(-1).end === baseline) {
    const time = prior.at(-1).end;
    events.push({ time, date: shortDate(time), description: 'Moved to Curing', curing: true, order: -1, firstHang: true });
  }
  events.sort((a, b) => a.time - b.time || (a.order ?? 0) - (b.order ?? 0));
  const latestLog = historyLogs.at(-1)?.log;
  for (const event of events) {
    const firstHang = event.firstHang || (hasFirstHang && (event.isBaseline || (baselineLog && event.log === baselineLog)));
    const editable = event.log || event.restIndex != null || event.initialStageIndex != null || firstHang;
    const item = document.createElement(editable ? 'button' : 'div');
    if (editable) item.type = 'button';
    item.className = event.isBaseline ? 'cut-log-event is-baseline' : 'cut-log-event';
    item.classList.toggle('is-fermentation', Boolean(event.fermentation));
    item.classList.toggle('is-curing', Boolean(event.curing));
    if (event.log) {
      item.dataset.logId = event.log.id;
      if (event.log === latestLog) item.classList.add('is-latest');
    }
    if (event.restIndex != null) {
      item.dataset.restIndex = event.restIndex;
    }
    if (event.initialStageIndex != null) item.dataset.initialStageIndex = event.initialStageIndex;
    if (firstHang) item.dataset.firstHang = '';
    const date = document.createElement('small');
    date.textContent = event.date;
    const label = document.createElement('strong');
    label.textContent = event.description;
    const marker = document.createElement('span');
    marker.className = 'cut-log-marker';
    marker.setAttribute('aria-hidden', 'true');
    const delta = document.createElement('small');
    if (event.isBaseline || (event.log === baselineLog && baselineLog)) delta.textContent = hasFirstHang ? 'First hang' : 'Start';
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
  if (showTarget && hasTarget) {
    const target = document.createElement('div');
    target.className = 'cut-log-target';
    target.classList.toggle('is-reached', reached);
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
  const nowY = 22 + progress * 54;
  const fmt = date => valid ? date.toLocaleString(undefined, dateOnly
    ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  chart.innerHTML = `<h3>${title}</h3>
    <svg viewBox="0 0 360 96" role="img" aria-label="Timer progress ${Math.round(progress * 100)} percent">
      <path class="cut-chart-grid" d="M25 22H335 M25 49H335 M25 76H335 M25 22V76 M102.5 22V76 M180 22V76 M257.5 22V76 M335 22V76"/>
      ${valid ? `<path class="cut-chart-forecast" d="M${nowX} ${nowY}L335 76"/>
      <path class="cut-chart-actual" d="M25 22L${nowX} ${nowY}"/>
      <circle class="cut-chart-point" cx="${nowX}" cy="${nowY}" r="${5 * markerScale}"/>
      <text x="${nowX}" y="${nowY - 9}" text-anchor="middle">${progress === 1 ? 'Due' : 'Now'}</text>` : ''}
    </svg>
    <div class="inspector-timer-dates"><div><small>${startLabel}</small><strong>${fmt(start)}</strong></div><div><small>${endLabel}</small><strong>${fmt(end)}</strong></div></div>`;
}

function drawChart(container, logged, rests, metrics, fermentation, hasTarget, prior, reachedOn, completed, completedOn, hasFirstHang, postCure, isPostCure, startWeight) {
  const baseline = hasFirstHang ? startWeight : logged[0].value;
  const lossMode = baseline > 0 && weightChartMode === "loss";
  const lossAt = value => (baseline - value) / baseline * 100;
  const latest = logged.at(-1);
  const lastRest = rests.at(-1);
  const origin = lastRest && lastRest.end >= latest.time
    ? { time: lastRest.end, value: lastRest.value } : latest;
  const stageStart = fermentation?.start?.getTime();
  const stageEnd = fermentation?.end?.getTime();
  const hasStage = Number.isFinite(stageStart) && stageEnd > stageStart;
  const finish = hasTarget && !completed && !isPostCure && reachedOn == null
    ? (hasStage ? fermentation.forecastDate : metrics.estFinishDate)?.getTime() : null;
  const firstTime = Math.min(logged[0].time, ...prior.map(stage => stage.start), hasStage ? stageStart : Infinity, ...rests.map(rest => rest.start));
  const lastTime = Math.max(firstTime + day, latest.time, completedOn || 0, finish || 0, postCure?.end || 0,
    hasStage ? stageEnd + (hasTarget ? (stageEnd - stageStart) * .65 : 0) : 0, ...rests.map(rest => rest.end));
  const span = lastTime - firstTime;
  const from = firstTime - span * .04;
  const to = lastTime + span * .07;
  const weights = logged.map(point => point.value).concat(hasTarget ? [metrics.targetWeight] : [], rests.map(rest => rest.value), prior.map(stage => stage.weight), postCure ? [postCure.weight] : []);
  const min = Math.min(...weights.map(value => lossMode ? lossAt(value) : value));
  const max = Math.max(...weights.map(value => lossMode ? lossAt(value) : value));
  const ideal = Math.max(lossMode ? 1 : 10, (max - min) / 3);
  const magnitude = 10 ** Math.floor(Math.log10(ideal));
  const step = ([1, 2, 2.5, 5, 10].find(size => size * magnitude >= ideal)) * magnitude;
  const low = Math.floor((min - Math.max(step * .7, (max - min) * .27)) / step) * step;
  const high = Math.ceil((max + Math.max(step, (max - min) * .45)) / step) * step;
  const x = time => 52 + (time - from) / (to - from) * 295;
  const plotBottom = 205;
  const dataBottom = 180;
  const yUnit = value => dataBottom - (value - low) / (high - low) * (dataBottom - 12);
  const y = value => yUnit(lossMode ? lossAt(value) : value);
  const firstRadius = 4.8 * markerScale;
  const currentRadius = 5.8 * markerScale;
  const transitionRadius = 4 * markerScale;
  const firstStage = hasStage ? fermentation : hasFirstHang ? prior.at(-1) : prior[0];
  const firstTone = hasFirstHang ? firstStage ? (firstStage.eq ? 'eq-hang' : 'fermentation-hang') : 'curing-hang'
    : firstStage ? firstStage.eq ? 'eq' : 'fermentation' : '';
  const firstMarker = firstStage && !hasFirstHang ? 'is-stage-entry' : 'is-start';
  function drawWeightMarker(time, value, marker, tone, radius, center, description) {
    const at = `cx="${x(time)}" cy="${y(value)}"`;
    return `<g class="cut-chart-weigh-marker${tone ? ` is-${tone}` : ''}">
      <circle class="cut-chart-point cut-chart-weigh-point ${marker}" ${at} r="${radius}"><title>${description}</title></circle>
      ${center ? `<circle class="cut-chart-weigh-center" ${at} r="${center * markerScale}"/>` : ''}
    </g>`;
  }
  function fromRim(startX, startY, endX, endY, radius) {
    const dx = endX - startX, dy = endY - startY;
    const length = Math.hypot(dx, dy);
    const offset = length ? Math.min(length, radius) / length : 0;
    return [startX + dx * offset, startY + dy * offset];
  }
  const segments = [];
  const replaySegments = [];
  const addSegment = (a, b, replay = true) => {
    segments.push([a, b]);
    if (replay) replaySegments.push([a, b]);
  };
  let actual = '';
  let cursor = null;
  let pauseUntil = -Infinity;
  const transitions = rests.filter(rest => rest.start >= logged[0].time);
  let nextRest = 0;
  function connect(point) {
    if (cursor && point.time >= cursor.time) {
      const endX = x(point.time), endY = y(point.value);
      const [startX, startY] = fromRim(x(cursor.time), y(cursor.value), endX, endY,
        cursor === logged[0] ? firstRadius : 0);
      addSegment([startX, startY], [endX, endY], false);
      replaySegments.push([[x(cursor.time), y(cursor.value)], [endX, endY]]);
      actual += `M${startX} ${startY}L${endX} ${endY}`;
    }
    cursor = point;
  }
  function connectRest(rest) {
    if (rest.start >= pauseUntil) connect({ time: rest.start, value: rest.value });
    pauseUntil = rest.returned ? rest.end : Infinity;
    cursor = rest.returned ? { time: rest.end, value: rest.value } : null;
  }
  for (const point of logged) {
    while (transitions[nextRest]?.start < point.time) connectRest(transitions[nextRest++]);
    if (point.time >= pauseUntil) connect(point);
  }
  while (nextRest < transitions.length) connectRest(transitions[nextRest++]);
  const grid = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => {
    const value = high - i * step;
    return `<path class="cut-chart-grid" d="M52 ${yUnit(value)}H347"/><path class="cut-chart-axis-tick" d="M48 ${yUnit(value)}H52"/><text x="45" y="${yUnit(value) + 4}" text-anchor="end">${lossMode ? Number(value.toFixed(1)) + '%' : value >= 0 ? Math.round(value).toLocaleString() + ' g' : ''}</text>`;
  }).join('');
  const restLabels = rests.map(rest => ({
    start: x(rest.start),
    x: (x(rest.start) + x(rest.end)) / 2,
    y: y(rest.value) - 10,
  }));
  const pauses = rests.map(rest => {
    const start = x(rest.start), end = x(rest.end), height = y(rest.value);
    addSegment([start, height], [end, height]);
    return `<rect class="cut-chart-rest-band" x="${start}" y="12" width="${Math.max(1, end - start)}" height="${plotBottom - 12}"/>

      <path class="cut-chart-rest" d="M${start} ${height}H${end}"/><circle class="cut-chart-return" cx="${end}" cy="${height}" r="${transitionRadius}"><title>${rest.returned ? 'Returned' : 'Scheduled return'} · ${shortDate(rest.end)}</title></circle>`;
  }).join('');
  const targetTime = reachedOn ?? (finish > (hasStage ? stageEnd : origin.time) ? finish : null);
  const targetX = targetTime == null ? 340 : x(targetTime);
  const targetY = y(metrics.targetWeight);
  const targetRadius = transitionRadius;
  const reachedMarkerY = reachedOn != null && logged.some(point => Math.hypot(
    x(point.time) - targetX, y(point.value) - targetY,
  ) < targetRadius + currentRadius) ? targetY + targetRadius + currentRadius + 3 : targetY;
  let projectedSegment;
  const forecastPath = (fromX, fromY, classes, originRadius = transitionRadius) => {
    const dx = targetX - fromX, dy = targetY - fromY;
    if (targetTime != null && targetX > fromX) projectedSegment = [[fromX, fromY], [targetX, targetY]];
    const distance = Math.hypot(dx, dy);
    if (!distance) return '';
    const ratio = 1 - Math.min(targetRadius + 1, distance / 4) / distance;
    const [startX, startY] = fromRim(fromX, fromY, targetX, targetY, Math.min(originRadius, distance / 4));
    addSegment([startX, startY], [targetX, targetY], false);
    return `<path class="${classes}" d="M${startX} ${startY}L${fromX + dx * ratio} ${fromY + dy * ratio}"/>`;
  };
  const forecastRadius = origin === logged[0] ? firstRadius : origin === latest ? currentRadius : transitionRadius;
  const forecast = !hasStage && finish > origin.time ? forecastPath(x(origin.time), y(origin.value), 'cut-chart-forecast', forecastRadius) : '';
  const stageWeight = logged.findLast(point => point.time <= stageStart)?.value ?? logged[0].value;
  const previousStage = prior.map(stage =>
    `<path class="cut-chart-fermentation cut-chart-past-stage ${stage.eq ? 'cut-chart-eq-stage' : ''}" d="M${x(stage.start)} ${y(stage.weight)}H${x(stage.end)}"><title>${stage.eq ? 'Initial EQ' : 'Fermentation'} · ${shortDate(stage.start)} – ${shortDate(stage.end)}</title></path>`).join('');
  const postStage = postCure ? `
    <path class="cut-chart-fermentation cut-chart-past-stage cut-chart-eq-stage cut-chart-post-cure" d="M${x(postCure.start)} ${y(postCure.weight)}H${x(postCure.end)}">
      <title>Post-cure EQ · ${shortDate(postCure.start)} – ${shortDate(postCure.end)}</title>
    </path>
    <circle class="cut-chart-fermentation-check cut-chart-eq-stage" cx="${x(postCure.end)}" cy="${y(postCure.weight)}" r="${transitionRadius}"><title>${postCure.completed ? 'Completed' : 'Due'} · ${shortDate(postCure.end)}</title></circle>` : '';
  const stage = hasStage ? `<path class="cut-chart-fermentation ${fermentation.eq ? 'cut-chart-eq-stage' : ''}" d="M${x(stageStart)} ${y(stageWeight)}H${x(stageEnd)}"/>
    ${hasTarget ? forecastPath(x(stageEnd), y(stageWeight), 'cut-chart-provisional cut-chart-forecast') : ''}
    <circle class="cut-chart-fermentation-check ${fermentation.eq ? 'cut-chart-eq-stage' : ''}" cx="${x(stageEnd)}" cy="${y(stageWeight)}" r="${transitionRadius}"><title>${fermentation.eq ? 'EQ ready' : 'Check due'} · ${new Date(stageEnd).toLocaleString()}</title></circle>` : '';
  const dateSpan = hasStage ? stageEnd - firstTime : span;
  const tickCount = Math.min(hasStage ? 3 : 5, Math.max(2, Math.floor(dateSpan / day) + 1));
  const showTargetBox = hasTarget && reachedOn == null && !isPostCure;
  const axisBottom = plotBottom;
  const axisY = axisBottom + 16;
  for (const stage of [...prior, ...(postCure ? [postCure] : []),
    ...(hasStage ? [{ start: stageStart, end: stageEnd, weight: stageWeight }] : [])]) {
    addSegment([x(stage.start), y(stage.weight)], [x(stage.end), y(stage.weight)]);
  }
  if (hasTarget) addSegment([52, targetY], [targetX, targetY], false);
  const scheduleTicks = Array.from({ length: tickCount }, (_, i) => firstTime + dateSpan * i / (tickCount - 1));
  const axisTimes = hasStage && finish > stageEnd
    ? [...scheduleTicks.filter((time, index) => time === stageEnd ||
      (x(stageEnd) - x(time) >= 43 && (index === 0 || x(time) - x(firstTime) >= 43))), finish]
    : scheduleTicks;
  const dates = axisTimes.map((time, index) => {
    const anchor = index === 0 ? 'start' : index === axisTimes.length - 1 ? 'end' : 'middle';
    const tickLabel = hasStage && time <= stageEnd && stageEnd - stageStart < day
      ? new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : shortDate(time);
    return `<path class="cut-chart-grid" d="M${x(time)} 12V${axisBottom}"/><path class="cut-chart-axis-tick" d="M${x(time)} ${axisBottom}v4"/><text x="${x(time)}" y="${axisY}" text-anchor="${anchor}">${tickLabel}</text>`;
  }).join('');
  const first = !hasFirstHang && prior.length ? { time: prior[0].start, value: prior[0].weight } : logged[0];
  const measuredLoss = hasFirstHang && lossAt(latest.value) >= 0.05
    ? lossAt(latest.value).toFixed(1) + '% lost' : '';
  const callouts = [
    { time: first.time, value: first.value, label: shortDate(first.time), kind: 'start' },
    ...(latest.time === first.time && latest.value === first.value ? [] :
      [{ time: latest.time, value: latest.value, label: shortDate(latest.time), loss: measuredLoss, kind: 'latest' }]),
    ...(showTargetBox ? [{ time: targetTime, value: metrics.targetWeight,
      label: 'Target', date: targetTime == null || hasStage ? '' : shortDate(targetTime), kind: 'target' }] : []),
  ];
  const markerPoints = [...logged, ...callouts, ...prior.map(stage => ({ time: stage.start, value: stage.weight })),
    ...rests.map(rest => ({ time: rest.end, value: rest.value })),
    ...(postCure ? [{ time: postCure.end, value: postCure.weight }] : []),
    ...(hasStage ? [{ time: stageEnd, value: stageWeight }] : [])];
  function drawCallout(point, placed) {
    const target = point.kind === 'target';
    const threeLines = target || Boolean(point.loss);
    const px = point.time == null ? targetX : x(point.time);
    const py = y(point.value);
    const width = threeLines ? 79 : 65;
    const height = threeLines ? 39 : 28;
    const above = target ? lossMode : !lossMode;
    const clampX = position => Math.max(53, Math.min(346 - width, position));
    const fits = ({ left, top }) => {
      if (top < 4 || top + height > axisBottom - (target ? 9 : 4)) return false;
      const right = left + width, bottom = top + height;
      const overlaps = (x1, y1, x2, y2) => right + 5 > x1 && left - 5 < x2 && bottom + 5 > y1 && top - 5 < y2;
      if (placed.some(box => overlaps(box.left, box.top, box.left + box.width, box.top + box.height))) return false;
      if (restLabels.some(label => overlaps(label.x - 20, label.y - 10, label.x + 20, label.y + 3))) return false;
      if (markerPoints.some(other => {
        const ox = other.time == null ? targetX : x(other.time), oy = y(other.value);
        return ox >= left - 8 && ox <= right + 8 && oy >= top - 8 && oy <= bottom + 8;
      })) return false;
      return !segments.some(([[x1, y1], [x2, y2]]) => {
        const start = Math.max(left - 3, x1), end = Math.min(right + 3, x2);
        if (start > end) return false;
        const slope = x2 === x1 ? 0 : (y2 - y1) / (x2 - x1);
        const first = x2 === x1 ? y1 : y1 + (start - x1) * slope;
        const last = x2 === x1 ? y2 : y1 + (end - x1) * slope;
        return Math.max(first, last) >= top - 4 && Math.min(first, last) <= bottom + 4;
      });
    };
    const lefts = [target ? px - width - 10 : px + 6, px - width / 2, px - width - 6, px + 26,
      ...Array.from({ length: 16 }, (_, index) => 53 + index * 15)].map(clampX);
    const tops = [py - height - 11, py + 11, ...Array.from({ length: 32 }, (_, index) => 4 + index * 6)];
    const spot = tops.flatMap(top => lefts.map(left => ({ left, top }))).filter(fits)
      .sort((a, b) => score(a) - score(b))[0];
    function score({ left, top }) {
      const wrongSide = above ? top + height > py : top < py;
      const endX = Math.max(left + 10, Math.min(left + width - 10, px));
      const edgeY = top < py ? top + height : top;
      return (wrongSide ? 350 : 0) + (target && left + width > px ? 80 : 0) + Math.hypot(endX - px, edgeY - py);
    }
    if (!spot) return '';
    placed.push({ ...spot, width, height });
    const tipX = Math.max(spot.left + 10, Math.min(spot.left + width - 10, px));
    const edgeY = spot.top < py ? spot.top + height : spot.top;
    const tipY = edgeY + (spot.top < py ? 5 : -5);
    const left = spot.left, right = left + width, top = spot.top, bottom = top + height;
    const topEdge = edgeY === top ? `H${tipX - 4}L${tipX} ${tipY}L${tipX + 4} ${top}` : '';
    const bottomEdge = edgeY === bottom ? `H${tipX + 4}L${tipX} ${tipY}L${tipX - 4} ${bottom}` : '';
    const outline = `M${left + 5} ${top}${topEdge}H${right - 5}Q${right} ${top} ${right} ${top + 5}
      V${bottom - 5}Q${right} ${bottom} ${right - 5} ${bottom}${bottomEdge}H${left + 5}
      Q${left} ${bottom} ${left} ${bottom - 5}V${top + 5}Q${left} ${top} ${left + 5} ${top}Z`;
    return `<g class="cut-chart-callout cut-chart-callout--${point.kind}">
      ${target ? '' : `<path class="cut-chart-leader" d="M${px} ${py}L${tipX} ${tipY}"/>`}
      ${target ? `<rect x="${left}" y="${top}" width="${width}" height="${height}" rx="5"/>`
        : `<path class="cut-chart-bubble" d="${outline}"/>`}
      <text x="${spot.left + width / 2}" y="${spot.top + 11}" text-anchor="middle">${point.approximate ? '≈ ' : ''}${weight(point.value)}</text>
      <text x="${spot.left + width / 2}" y="${spot.top + 23}" text-anchor="middle">${point.label}</text>
      ${threeLines ? `<text x="${spot.left + width / 2}" y="${spot.top + 34}" text-anchor="middle">${target ? point.date || metrics.targetLossPct + '% loss' : point.loss}</text>` : ''}
    </g>`;
  }
  const placed = [];
  const labels = [...callouts].reverse().map(point => drawCallout(point, placed)).join('');
  const title = isPostCure ? 'Weight history &amp; Post-cure EQ'
    : hasStage ? fermentation.eq ? 'EQ schedule' : 'Fermentation &amp; weight target' : 'Weight history';
  const now = Date.now();
  const replayEnd = Math.max(latest.time, projectedSegment ? targetTime : 0, ...prior.map(stage => stage.end),
    ...rests.map(rest => rest.returned ? rest.end : Math.min(now, rest.end)),
    ...(hasStage ? [fermentation.eq ? stageEnd : Math.min(now, stageEnd)] : []),
    ...(postCure ? [postCure.completed ? postCure.end : Math.min(now, postCure.end)] : []));
  const replaySpan = replayEnd - firstTime;
  const clipId = 'cut-chart-replay-' + ++chartSequence;
  const replayPath = [...replaySegments, ...(projectedSegment ? [projectedSegment] : [])].filter(([start, end]) => end[0] > start[0])
    .sort(([a], [b]) => a[0] - b[0]);
  container.innerHTML = `<div class="cut-chart-header"><h3>${title}</h3>
    ${baseline > 0 ? `<div class="cut-chart-modes" role="group" aria-label="Chart view">
      <button type="button" data-chart-mode="weight" aria-pressed="${!lossMode}">Weight</button>
      <button type="button" data-chart-mode="loss" aria-pressed="${lossMode}">% Loss</button>
    </div>` : ''}</div><svg viewBox="0 0 360 ${axisY + 18}" role="img" aria-label="${lossMode ? 'Percentage lost' : 'Weight history'} and scheduled stages">
    <defs><clipPath id="${clipId}"><rect x="0" y="0" width="360" height="${axisY + 18}"/></clipPath></defs>
    ${grid}${dates}<path class="cut-chart-axis" d="M52 12V${axisBottom}H347"/>${hasTarget ? `<path class="cut-chart-target" d="M52 ${targetY}H${targetX - targetRadius}"/>` : ''}
    <g class="cut-chart-unreplayed-markers" aria-hidden="true"></g>
    <g class="cut-chart-replay-path" clip-path="url(#${clipId})">
    ${pauses}${stage}${previousStage}${postStage}<path class="cut-chart-actual" d="${actual}"/>${forecast}
    </g>
    ${restLabels.map(label => `<text class="cut-chart-eq-label" data-replay-start="${label.start}" x="${label.x}" y="${label.y}" text-anchor="middle">EQ rest</text>`).join('')}
    <g class="cut-chart-static-labels">${labels}</g>
    ${showTargetBox ? `<g class="cut-chart-callout cut-chart-target-marker${projectedSegment ? ' is-projected' : ''}"><circle class="cut-chart-target-point" cx="${targetX}" cy="${targetY}" r="${targetRadius}"/></g>` : ''}
    <g class="cut-chart-replay-markers">
    ${prior.filter((item, index) => !logged.some(point => point.time === item.start && point.value === item.weight)
      && !prior.slice(index + 1).some(later => later.start === item.start && later.weight === item.weight))
      .map(stage => drawWeightMarker(stage.start, stage.weight, 'is-stage-entry', stage.eq ? 'eq' : 'fermentation',
        firstRadius, 2.4, `${stage.eq ? 'Entered EQ' : 'Entered fermentation'} · ${shortDate(stage.start)}`)).join('')}
    ${logged.map((point, index) => {
      const current = point === latest;
      const marker = index === 0 ? firstMarker : current ? 'is-current' : 'is-intermediate';
      return drawWeightMarker(point.time, point.value, marker, index ? '' : firstTone,
        index ? current ? currentRadius : 3.8 * markerScale : firstRadius,
        index ? current ? 3.2 : 1.65 : firstStage ? 2.4 : 0,
        `${shortDate(point.time)}: ${weight(point.value)}`);
    }).join('')}
    </g>
    ${reachedOn != null ? `<g class="cut-chart-callout cut-chart-target-marker"><title>Target reached · ${shortDate(targetTime)}</title>
      ${reachedMarkerY === targetY ? '' : `<path class="cut-chart-leader" d="M${targetX} ${targetY + 6}V${reachedMarkerY - targetRadius}"/>`}
      <circle class="cut-chart-target-point is-reached" cx="${targetX}" cy="${reachedMarkerY}" r="${targetRadius}"/>
      <path class="cut-chart-target-check" d="M${targetX - 2.6} ${reachedMarkerY}l1.75 1.75 3.45 -3.5"/></g>` : ''}
    <g class="cut-chart-selection" aria-hidden="true"></g>
  </svg>${replaySpan > 0 ? `<div class="cut-chart-scrubber"><span aria-hidden="true">${shortDate(firstTime)}</span><input type="range" aria-label="Replay weight history by date" min="0" max="1000" value="0"><span aria-hidden="true">${shortDate(replayEnd)}</span></div>` : ''}`;
  for (const button of container.querySelectorAll('[data-chart-mode]')) {
    button.addEventListener('click', () => {
      const stageEstimate = container.querySelector(':scope > .inspector-estimate');
      weightChartMode = button.dataset.chartMode;
      drawChart(container, logged, rests, metrics, fermentation, hasTarget, prior, reachedOn, completed, completedOn, hasFirstHang, postCure, isPostCure, startWeight);
      if (stageEstimate) container.append(stageEstimate);
      container.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
    });
  }
  const scrubber = container.querySelector('.cut-chart-scrubber input');
  if (!scrubber) return;
  const staticLabels = container.querySelector('.cut-chart-static-labels');
  const selection = container.querySelector('.cut-chart-selection');
  const clip = container.querySelector('clipPath rect');
  const svg = container.querySelector('svg');
  const pendingMarkers = container.querySelector('.cut-chart-unreplayed-markers');
  const coloredMarkers = container.querySelector('.cut-chart-replay-markers');
  const eqLabels = svg.querySelectorAll('[data-replay-start]');
  const projectedMarker = svg.querySelector('.cut-chart-target-marker.is-projected');
  if (projectedMarker) coloredMarkers.append(projectedMarker);
  for (const point of svg.querySelectorAll('.cut-chart-return, .cut-chart-fermentation-check')) {
    coloredMarkers.append(point);
  }
  const markers = [...coloredMarkers.children].map(element => {
    const point = element.querySelector('.cut-chart-weigh-point, .cut-chart-target-point') ?? element;
    const placeholder = document.createElementNS(svg.namespaceURI, 'circle');
    for (const attribute of ['cx', 'cy', 'r']) placeholder.setAttribute(attribute, point.getAttribute(attribute));
    pendingMarkers.append(placeholder);
    return { element, placeholder, x: Number(point.getAttribute('cx')) };
  });
  function selectReading() {
    const requestedTime = firstTime + replaySpan * Number(scrubber.value) / 1000;
    const exact = requestedTime <= latest.time
      ? logged.findLast(point => Math.abs(point.time - requestedTime) <= replaySpan / 2000) : null;
    const time = exact?.time ?? requestedTime;
    const cursorX = x(time);
    const segment = replayPath.findLast(([start, end]) => cursorX >= start[0] && cursorX <= end[0]);
    const previous = logged.findLast(point => point.time <= time);
    const firstValue = prior[0]?.weight ?? logged[0].value;
    const cursorY = exact ? y(exact.value) : segment
      ? segment[0][1] + (segment[1][1] - segment[0][1]) * (cursorX - segment[0][0]) / (segment[1][0] - segment[0][0])
      : y(previous?.value ?? firstValue);
    const unit = low + (dataBottom - cursorY) / (dataBottom - 12) * (high - low);
    const value = exact?.value ?? (lossMode ? baseline * (1 - unit / 100) : unit);
    const label = shortDate(time);
    const loss = lossAt(value).toFixed(1) + '% lost';
    staticLabels.style.display = 'none';
    svg.classList.add('is-replaying');
    for (const label of eqLabels) label.style.visibility = Number(label.dataset.replayStart) > cursorX ? 'hidden' : '';
    clip.setAttribute('width', cursorX);
    for (const marker of markers) {
      const ahead = marker.x > cursorX;
      marker.element.style.visibility = ahead ? 'hidden' : '';
      marker.placeholder.style.visibility = ahead ? 'visible' : 'hidden';
    }
    scrubber.setAttribute('aria-valuetext', [label, exact ? weight(value) : 'Approx. ' + weight(value), loss].join(', '));
    selection.innerHTML = `<path class="cut-chart-cursor" d="M${cursorX} 12V${plotBottom}"/>
      <circle class="cut-chart-cursor-marker" cx="${cursorX}" cy="${cursorY}" r="6"/>
      ${drawCallout({ time, value, label, loss, kind: 'selected', approximate: !exact }, [])}`;
  }
  function releaseReading() {
    staticLabels.style.display = '';
    svg.classList.remove('is-replaying');
    clip.setAttribute('width', 360);
    for (const marker of markers) marker.element.style.visibility = '';
    for (const label of eqLabels) label.style.visibility = '';
    selection.replaceChildren();
    scrubber.value = '0';
    scrubber.removeAttribute('aria-valuetext');
  }
  scrubber.addEventListener('pointerdown', selectReading);
  scrubber.addEventListener('input', selectReading);
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
    scrubber.addEventListener(event, releaseReading);
  }
  scrubber.addEventListener('change', () => {
    if (!scrubber.matches(':focus-visible')) releaseReading();
  });
}
