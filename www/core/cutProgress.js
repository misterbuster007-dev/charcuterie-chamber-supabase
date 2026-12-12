import { currentBaselineLog, getCutEqRests, hasCuringBaseline, normalizeFridgeStatus, parseIsoDateOnly } from './curingMath.js?v=batch-post-cure';

const day = 86400000;
const markerScale = 1.3;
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
  if (fermentation && !fermentation.eq && graphLogs.length && baselineIndex <= 0) {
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
    reached ? firstReached?.time ?? graphLogs.at(-1).time : null, completed, completedOn, hasFirstHang, postCure, isPostCure);

  const strip = document.createElement('div');
  strip.className = 'cut-log-strip';
  strip.setAttribute('aria-label', 'Cut history, scroll horizontally');
  strip.tabIndex = 0;
  const historyLogs = hasFirstHang ? hangLogs : logged;
  const events = historyLogs.map(point => ({ ...point, date: shortDate(point.time), description: weight(point.value) }));
  if (Number.isFinite(baseline) && startWeight > 0 && !baselineLog) events.push({ time: baseline, date: shortDate(baseline), description: weight(startWeight), isBaseline: true });
  for (const rest of rests) {
    const restIndex = rest.returned ? rest.index : undefined;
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

function drawChart(container, logged, rests, metrics, fermentation, hasTarget, prior, reachedOn, completed, completedOn, hasFirstHang, postCure, isPostCure) {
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
  const weights = logged.map(point => point.value).concat(hasTarget ? [metrics.targetWeight] : [], rests.map(rest => rest.value), prior.map(stage => stage.weight));
  const min = Math.min(...weights);
  const max = Math.max(...weights);
  const ideal = Math.max(10, (max - min) / 3);
  const magnitude = 10 ** Math.floor(Math.log10(ideal));
  const step = ([1, 2, 2.5, 5, 10].find(size => size * magnitude >= ideal)) * magnitude;
  const low = Math.floor((min - Math.max(step * .7, (max - min) * .27)) / step) * step;
  const high = Math.ceil((max + Math.max(step, (max - min) * .45)) / step) * step;
  const x = time => 52 + (time - from) / (to - from) * 295;
  const y = value => 175 - (value - low) / (high - low) * 163;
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
    return `<path class="cut-chart-grid" d="M52 ${y(value)}H347"/><path class="cut-chart-axis-tick" d="M48 ${y(value)}H52"/><text x="45" y="${y(value) + 4}" text-anchor="end">${value >= 0 ? Math.round(value).toLocaleString() + ' g' : ''}</text>`;
  }).join('');
  const pauses = rests.map(rest => `<rect class="cut-chart-rest-band" x="${x(rest.start)}" y="12" width="${Math.max(1, x(rest.end) - x(rest.start))}" height="163"/>${x(rest.end) - x(rest.start) >= 55 ? `<text class="cut-chart-eq-label" x="${(x(rest.start) + x(rest.end)) / 2}" y="38" text-anchor="middle">EQ rest</text>` : ''}
    <path class="cut-chart-rest" d="M${x(rest.start)} ${y(rest.value)}H${x(rest.end)}"/><circle class="cut-chart-return" cx="${x(rest.end)}" cy="${y(rest.value)}" r="${transitionRadius}"><title>${rest.returned ? 'Returned' : 'Scheduled return'} · ${shortDate(rest.end)}</title></circle>`).join('');
  const targetTime = reachedOn ?? (finish > (hasStage ? stageEnd : origin.time) ? finish : null);
  const targetX = targetTime == null ? 340 : x(targetTime);
  const targetY = y(metrics.targetWeight);
  const targetRadius = transitionRadius;
  const reachedMarkerY = reachedOn != null && logged.some(point => Math.hypot(
    x(point.time) - targetX, y(point.value) - targetY,
  ) < targetRadius + currentRadius) ? targetY + targetRadius + currentRadius + 3 : targetY;
  const forecastPath = (fromX, fromY, classes, originRadius = transitionRadius) => {
    const dx = targetX - fromX, dy = targetY - fromY;
    const distance = Math.hypot(dx, dy);
    if (distance <= targetRadius + originRadius + 1) return '';
    const ratio = 1 - (targetRadius + 1) / distance;
    const [startX, startY] = fromRim(fromX, fromY, targetX, targetY, originRadius);
    return `<path class="${classes}" d="M${startX} ${startY}L${fromX + dx * ratio} ${fromY + dy * ratio}"/>`;
  };
  const forecastRadius = origin === logged[0] ? firstRadius : origin === latest ? currentRadius : transitionRadius;
  const forecast = !hasStage && finish > origin.time ? forecastPath(x(origin.time), y(origin.value), 'cut-chart-forecast', forecastRadius) : '';
  const stageWeight = logged.findLast(point => point.time <= stageStart)?.value ?? logged[0].value;
  const forecastStart = forecast ? { x: x(origin.time), y: y(origin.value) }
    : hasStage && hasTarget ? { x: x(stageEnd), y: y(stageWeight) } : null;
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
  const targetBoxTop = targetY + 10;
  const axisBottom = showTargetBox ? Math.max(175, targetBoxTop + 39 + 5) : 175;
  const axisY = Math.max(194, axisBottom + 15);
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
  const callouts = [
    { time: first.time, value: first.value, label: shortDate(first.time), kind: 'start' },
    ...(latest.time === first.time && latest.value === first.value ? [] :
      [{ time: latest.time, value: latest.value, label: shortDate(latest.time), kind: 'latest' }]),
    ...(showTargetBox ? [{ time: targetTime, value: metrics.targetWeight,
      label: 'Target', date: targetTime == null || hasStage ? '' : shortDate(targetTime), kind: 'target' }] : []),
  ];
  const markerPoints = [...logged, ...callouts, ...(hasStage ? [{ time: stageEnd, value: stageWeight }] : [])];
  const placed = [];
  const labels = (showTargetBox ? [callouts.at(-1), ...callouts.slice(0, -1)] : callouts).map(point => {
    const px = point.time == null ? 340 : x(point.time);
    const py = y(point.value);
    const width = point.kind === 'target' ? 73 : 63;
    const clampX = position => Math.max(53, Math.min(346 - width, position));
    const makesRoom = ({ left, top }) => markerPoints.every(other => {
      if (other.time == null) return true;
      const ox = x(other.time), oy = y(other.value);
      return ox < left - 8 || ox > left + width + 8 || oy < top - 8 || oy > top + 36;
    });
    const coversForecast = ({ left, top }) => {
      if (!forecastStart || targetX <= forecastStart.x) return false;
      const overlapStart = Math.max(left - 2, forecastStart.x);
      const overlapEnd = Math.min(left + width + 2, targetX);
      if (overlapEnd < overlapStart) return false;
      const heightAt = horizontal => forecastStart.y +
        (targetY - forecastStart.y) * (horizontal - forecastStart.x) / (targetX - forecastStart.x);
      const a = heightAt(overlapStart), b = heightAt(overlapEnd);
      return Math.max(a, b) >= top - 2 && Math.min(a, b) <= top + 30;
    };
    const fits = ({ left, top }) => top >= 13 && top <= 143 && makesRoom({ left, top }) && !coversForecast({ left, top })
      && Math.hypot(
        px - Math.max(left + 10, Math.min(left + width - 10, px)),
        py - (top < py ? top + 33 : top - 5)
      ) >= 10 && placed.every(other =>
      left + width + 3 <= other.left || other.left + other.width + 3 <= left ||
      top + 32 <= other.top || other.top + other.height + 4 <= top);
    const options = [py - 43, py - 68, 13, py + 16, py + 40].flatMap(top =>
      [px + 6, px + 26, px + width + 8, px - width - 6, px - width / 2].map(position => ({ left: clampX(position), top })));
    const freeSlots = Array.from({ length: 4 }, (_, i) => 25 + i * 31).flatMap(top =>
      [53, 346 - width].map(left => ({ left, top })));
    const target = point.kind === 'target';
    const height = target ? 39 : 28;
    const spot = target
      ? { left: clampX(px - width - 10), top: targetBoxTop }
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
      const below = top + 28 > py;
      const leftSide = left < px;
      return (below ? 1000 : 0) + (leftSide ? 350 : 0) + Math.hypot(endX - px, endY - py);
    }
    if (!spot) return '';
    placed.push({ ...spot, width, height });
    const tipX = Math.max(spot.left + 10, Math.min(spot.left + width - 10, px));
    const edgeY = spot.top < py ? spot.top + 28 : spot.top;
    const tipY = edgeY + (spot.top < py ? 5 : -5);
    const left = spot.left, right = left + width, top = spot.top, bottom = top + height;
    const topEdge = edgeY === top ? `H${tipX - 4}L${tipX} ${tipY}L${tipX + 4} ${top}` : '';
    const bottomEdge = edgeY === bottom ? `H${tipX + 4}L${tipX} ${tipY}L${tipX - 4} ${bottom}` : '';
    const outline = `M${left + 5} ${top}${topEdge}H${right - 5}Q${right} ${top} ${right} ${top + 5}
      V${bottom - 5}Q${right} ${bottom} ${right - 5} ${bottom}${bottomEdge}H${left + 5}
      Q${left} ${bottom} ${left} ${bottom - 5}V${top + 5}Q${left} ${top} ${left + 5} ${top}Z`;
    return `<g class="cut-chart-callout cut-chart-callout--${point.kind}">
      ${target ? `<circle class="cut-chart-target-point" cx="${px}" cy="${py}" r="${targetRadius}"/>`
        : `<path class="cut-chart-leader" d="M${px} ${py}L${tipX} ${tipY}"/>`}
      ${target ? `<rect x="${left}" y="${top}" width="${width}" height="${height}" rx="5"/>`
        : `<path class="cut-chart-bubble" d="${outline}"/>`}
      <text x="${spot.left + width / 2}" y="${spot.top + 11}" text-anchor="middle">${weight(point.value)}</text>
      <text x="${spot.left + width / 2}" y="${spot.top + 23}" text-anchor="middle">${point.label}</text>
      ${point.kind === 'target' ? `<text x="${spot.left + width / 2}" y="${spot.top + 34}" text-anchor="middle">${point.date || metrics.targetLossPct + '% loss'}</text>` : ''}
    </g>`;
  }).join('');
  const title = isPostCure ? 'Weight history &amp; Post-cure EQ'
    : hasStage ? fermentation.eq ? 'EQ schedule' : 'Fermentation &amp; weight target' : 'Weight history';
  container.innerHTML = `<h3>${title}</h3><svg viewBox="0 0 360 ${axisY + 18}" role="img" aria-label="Weight history and scheduled stages">
    ${grid}${dates}<path class="cut-chart-axis" d="M52 12V${axisBottom}H347"/>${pauses}${hasTarget ? `<path class="cut-chart-target" d="M52 ${targetY}H${targetX - targetRadius}"/>` : ''}
    ${stage}${previousStage}${postStage}<path class="cut-chart-actual" d="${actual}"/>${forecast}
    ${labels}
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
    ${reachedOn != null ? `<g class="cut-chart-callout cut-chart-target-marker"><title>Target reached · ${shortDate(targetTime)}</title>
      ${reachedMarkerY === targetY ? '' : `<path class="cut-chart-leader" d="M${targetX} ${targetY + 6}V${reachedMarkerY - targetRadius}"/>`}
      <circle class="cut-chart-target-point is-reached" cx="${targetX}" cy="${reachedMarkerY}" r="${targetRadius}"/>
      <path class="cut-chart-target-check" d="M${targetX - 2.6} ${reachedMarkerY}l1.75 1.75 3.45 -3.5"/></g>` : ''}
  </svg>`;
}
