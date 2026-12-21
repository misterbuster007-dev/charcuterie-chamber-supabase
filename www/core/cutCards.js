import {
  computeCutMetrics, computeFermentationInfo, computeFridgeScheduleInfo, formatShortSlashedDate,
  getFermentationStart, getLatestCutWeight, normalizeCutSilhouette, normalizeFridgeStatus,
  parseDateFlexible, parseIsoDateOnly, todayIsoDate,
} from './curingMath.js?v=batch-summary-1';
import { getCutArtwork } from './cutArtwork.js?v=chamber-summary';
import { batchPieceLabel } from './batchView.js?v=card-text-1';
import {
  formatCompactFermentationTiming, fridgeProgress, progressPill, renderListProgress,
  renderProgressRing, singleCutProgress, timerProgressColor, weightProgressColor,
} from './cardProgress.js?v=card-progress-1';

export function computeVisualDimensions(cut) {
  const silhouette = normalizeCutSilhouette(cut?.cut_type, cut?.name);
  const weightRef = Math.max(150, Number(cut?.start_weight_g || cut?.current_weight_g || cut?.green_weight_g || 500));
  const weightNorm = Math.min(1, Math.max(0, (weightRef - 250) / 2250));
  const scale = 0.8 + weightNorm * 0.34;

  const { artwork, width, height } = getCutArtwork(silhouette, cut?.name, cut?.cut_type);
  return {
    artwork,
    widthPx: Math.round(width * scale),
    heightPx: Math.round(height * scale),
  };
}

export function cutArtworkUrl(artwork) {
  if (artwork === 'chorizo') return './cuts/chorizo.svg?v=rope-attachment';
  const version = artwork === 'pork_leg' || artwork === 'pork_leg_bone_in' ? '?v=pork-leg' : '';
  return `./cuts/${artwork}.svg${version}`;
}

export function renderCutArtwork(artwork, width, height, className = '') {
  return `<img class="cut-artwork ${className}" src="${cutArtworkUrl(artwork)}" width="${width}" height="${height}" alt="" draggable="false">`;
}

export function renderListThumbnail(cuts) {
  const visible = cuts.slice(0, 3);
  return `<div class="cut-list-thumbnail${visible.length > 1 ? ' cut-list-thumbnail--stack' : ''}">${visible.map((cut, index) => {
    const { artwork } = computeVisualDimensions(cut);
    return `<span class="cut-list-thumb-layer" style="--thumb-offset:${index - (visible.length - 1) / 2}">${renderCutArtwork(artwork, 44, 44)}</span>`;
  }).join('')}</div>`;
}

export function formatShortDate(isoStr) {
  if (!isoStr) return '';
  const m = String(isoStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1].slice(-2)}`;
  return String(isoStr).slice(0, 8);
}

function renderHangingStage(cut, ring = '') {
  const dim = computeVisualDimensions(cut);
  return `
    <div class="cut-stage-box cut-stage-box--hanging">
      <div class="cut-visual-wrap" data-artwork="${dim.artwork}" style="--art-height:${dim.heightPx}px">
        <div class="hanger-stack" aria-hidden="true">
          <div class="hook-loop"></div>
          <div class="hook-line"></div>
        </div>
        ${renderCutArtwork(dim.artwork, dim.widthPx, dim.heightPx)}
        ${ring}
      </div>
    </div>
  `;
}

export function renderCardArtwork(cuts, zone, view, percent, tone) {
  if (view === 'list') return renderListThumbnail(cuts);
  const ring = percent == null ? '' : renderProgressRing(percent, tone, `${Math.round(percent)}%`);
  const visible = cuts.slice(0, 3);
  return `<div class="cut-card-art ${cuts.length > 1 ? 'cut-card-art--stack' : ''}" style="--art-front-offset:${(visible.length - 1) / 2}">
    ${visible.map((cut, index) => {
      const art = zone === 'fridge' ? renderFridgeStage(cut) : zone === 'completed' ? renderCompletedStage(cut)
        : renderHangingStage(cut, index === visible.length - 1 ? ring : '');
      return `<div class="cut-card-art-layer" style="--art-layer:${index};--art-offset:${index - (visible.length - 1) / 2}">${art}</div>`;
    }).join('')}
    ${zone === 'fridge' ? ring : ''}
  </div>`;
}

export function renderCompletedStage(cut) {
  const { artwork, widthPx, heightPx } = computeVisualDimensions(cut);
  return `
    <div class="cut-stage-box cut-stage-box--completed" aria-hidden="true">
      <div class="completed-cut-rest" style="width:${heightPx}px;height:${widthPx}px;">
        ${renderCutArtwork(artwork, widthPx, heightPx)}
      </div>
      <div class="completed-cut-shelf"></div>
    </div>
  `;
}

function renderFridgeStage(cut) {
  const dim = computeVisualDimensions(cut);
  const w = Math.max(18, Math.min(48, Math.round(dim.widthPx * 0.72)));
  const h = Math.max(38, Math.min(64, Math.round(dim.heightPx * 0.72)));
  const method = String(cut?.cure_method || '').toLowerCase();

  if (method === 'wet_brine') {
    return `
      <div class="cut-stage-box cut-stage-box--fridge">
        <div class="brine-tank-frame">
          ${renderCutArtwork(dim.artwork, w, Math.min(h, 52), 'brine-cut-in-tank')}
          <div class="brine-liquid-fill"></div>
          <svg class="brine-wave-anim" viewBox="0 0 120 16" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0,8 C12,2 24,14 36,8 C48,2 60,14 72,8 C84,2 96,14 108,8 C114,5 117,6 120,8 L120,16 L0,16 Z" fill="rgba(56, 189, 248, 0.34)" />
            <path d="M0,8 C12,2 24,14 36,8 C48,2 60,14 72,8 C84,2 96,14 108,8 C114,5 117,6 120,8" fill="none" stroke="rgba(186, 230, 253, 0.9)" stroke-width="1.6" />
            <path d="M0,12 C15,7 27,15 42,11 C57,7 69,15 84,11 C99,7 111,14 120,11" fill="none" stroke="rgba(125, 211, 252, 0.55)" stroke-width="1.1" />
          </svg>
        </div>
      </div>
    `;
  }

  if (method === 'dry_cure') {
    return `
      <div class="cut-stage-box cut-stage-box--fridge">
        <div class="salt-container-frame">
          ${renderCutArtwork(dim.artwork, Math.max(24, w), Math.max(46, h), 'salt-cut-rotated')}
          <div class="salt-bed-fill"></div>
          <div class="salt-specks-layer"></div>
        </div>
      </div>
    `;
  }

  return `
    <div class="cut-stage-box cut-stage-box--fridge">
      <div class="vac-baggie-frame">
        <div class="vac-baggie-seal"></div>
        <div class="vac-baggie-inner">
          ${renderCutArtwork(dim.artwork, w, Math.min(h, 62))}
        </div>
      </div>
    </div>
  `;
}

export function escapeCardName(name) {
  const text = document.createElement('span');
  text.textContent = name || '';
  return text.innerHTML;
}

export function originalCutStart(cut) {
  if (cut.original_start_date) return cut.original_start_date;
  return [cut.start_date, cut.chamber_start_date, cut.last_fermentation_started_at,
    ...(cut.initial_stages ?? []).map(stage => stage.started_at)]
    .filter(Boolean).map(value => value.slice(0, 10)).filter(parseIsoDateOnly).sort()[0];
}

export function formatEqTargetDate(date) {
  return date ? formatShortSlashedDate(parseIsoDateOnly(date)) || formatShortDate(date) : '';
}

export function formatEqListDetail(countdown, readyDate) {
  return readyDate ? `${countdown} · Target ${readyDate}` : countdown;
}

export function formatFermentationDetail(timing) {
  return timing.remainingHours == null ? 'Set a start time' : `Elapsed: ${timing.elapsedHours.toFixed(1)}h`;
}

export function formatCuringDetail(weight, target, showRemaining) {
  if (!showRemaining || !(weight > 0 && target > 0)) return `Target: ${target}g`;
  return weight > target ? `${Math.ceil(weight - target)}g to target` : 'At target weight';
}

export function renderEqVisualDetails(status, weight, countdown, readyDate) {
  return `<div class="cut-card-info">
    <div class="cut-batch-summary">${status}</div>
    <div class="cut-weight">${weight || '—'}</div>
    <div class="cut-meta cut-meta--countdown">${countdown}</div>
    <div class="cut-meta">${readyDate ? 'Target: ' + readyDate : ''}</div>
  </div>`;
}

export function renderCompletedWeights(start, final, loss) {
  const formatWeight = value => value > 0
    ? value.toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' g' : '—';
  return `<div class="cut-weight">
    <span class="cut-weight-reference" title="Starting weight">${formatWeight(start)}</span>
    <span class="cut-weight-reference" aria-hidden="true">→</span>
    <span class="cut-weight--final" title="Final weight">${formatWeight(final)}</span>
  </div>
  <div class="cut-meta">${loss == null ? 'Weight loss: —' : `Weight ${loss < 0 ? 'gain' : 'loss'}: ${Math.abs(loss).toFixed(1)}%`}</div>`;
}

export function renderBatchPieceCard(cut, { showChamber = true, getChamberMeta } = {}) {
  const zone = cut.status === 'completed' ? 'completed' : cut.zone;
  const name = escapeCardName(batchPieceLabel(cut));
  const date = formatShortDate(originalCutStart(cut)) || '—';
  const w = getLatestCutWeight(cut, cut.logs);
  const chamber = showChamber ? `<div class="cut-meta">${escapeCardName(getChamberMeta(zone).title)}</div>` : '';
  if (zone === 'completed') {
    const startWeight = Number(cut.start_weight_g);
    const weightChange = startWeight > 0 && w > 0 ? (startWeight - w) / startWeight * 100 : null;
    const completedAt = parseDateFlexible(cut.completed_at);
    const doneDate = completedAt ? formatShortSlashedDate(completedAt) : '—';
    return `<div class="cut-card-top"><span title="Start date">${date}</span><span class="pill-badge emerald" title="Completion date">${doneDate}</span></div>
      ${renderListThumbnail([cut])}
      <div class="cut-card-info">
        <div class="cut-name">${name}</div>
        ${renderCompletedWeights(startWeight, w, weightChange)}
        ${chamber}
      </div>`;
  }
  if (zone === 'fridge') {
    const { sched, statusLabel, percent, tone } = singleCutProgress(cut, zone);
    const formattedReady = formatEqTargetDate(cut.ready_date);
    return `<div class="cut-card-top"><span title="Start date">${date}</span>${progressPill(statusLabel, tone)}</div>
      ${renderListThumbnail([cut])}
      <div class="cut-card-info">
        <div class="cut-name">${name}</div>
        <div class="cut-weight">${w > 0 ? `${w}g` : '—'}</div>
        <div class="cut-meta cut-meta--countdown">${formatEqListDetail(sched.countdownLabel, formattedReady)}</div>
        ${chamber}
        ${renderListProgress(percent, tone, 'fridge')}
      </div>`;
  }
  const { m, ferment, tone, completionPct, stageValue } = singleCutProgress(cut, zone);
  const startWeight = Number(cut.start_weight_g);
  const meta = ferment
    ? formatFermentationDetail(ferment)
    : formatCuringDetail(w, m.targetWeight, true);
  const weightHtml = ferment
    ? `<div class="cut-weight">${w > 0 ? `${w}g` : '—'}</div>`
    : `<div class="cut-weight">
        <span title="Current weight">${w > 0 ? `${w}g` : '—'}</span>
        <span class="cut-weight-reference" aria-hidden="true">/</span>
        <span class="cut-weight-reference" title="Starting weight">${startWeight > 0 ? `${startWeight}g` : '—'}</span>
      </div>`;
  return `<div class="cut-card-top"><span title="Start date">${date}</span>${progressPill(stageValue, tone)}</div>
    ${renderListThumbnail([cut])}
    <div class="cut-card-info">
      <div class="cut-name">${name}</div>
      ${weightHtml}
      <div class="cut-meta">${meta}</div>
      ${chamber}
      ${renderListProgress(completionPct, tone, zone)}
    </div>`;
}

export function getBatchCardSummary(cuts, zone) {
  const starts = cuts.map(originalCutStart).filter(Boolean).sort();
  const first = starts[0];
  const last = starts.at(-1);
  const firstDate = parseIsoDateOnly(first);
  const lastDate = parseIsoDateOnly(last);
  const date = firstDate && lastDate && first !== last
    ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).formatRange(firstDate, lastDate)
    : formatShortDate(first);
  const compactDate = first && first !== last
    ? `${first.slice(0, 7) === last.slice(0, 7) ? first.slice(8, 10) : formatShortDate(first).slice(0, 5)}–${formatShortDate(last).slice(0, 5)}`
    : date;
  if (zone === 'completed') {
    const starts = cuts.map(cut => Number(cut.start_weight_g));
    const finals = cuts.map(cut => getLatestCutWeight(cut, cut.logs));
    const total = weights => weights.every(weight => weight > 0) ? weights.reduce((sum, weight) => sum + weight, 0) : 0;
    const start = total(starts), final = total(finals);
    const completionDates = cuts.map(cut => parseDateFlexible(cut.completed_at)).filter(Boolean).map(Number).sort((a, b) => a - b);
    const firstDone = completionDates[0], lastDone = completionDates.at(-1);
    const doneDate = firstDone ? formatShortSlashedDate(new Date(firstDone)) : '—';
    const lastDoneDate = lastDone ? formatShortSlashedDate(new Date(lastDone)) : doneDate;
    return {
      date, compactDate, start, final,
      loss: start && final ? (start - final) / start * 100 : null,
      doneDate: lastDoneDate === doneDate ? doneDate : `${doneDate}–${lastDoneDate}`,
    };
  }
  if (zone === 'curing') {
    let start = 0, current = 0, minLoss = 0, maxLoss = 0, gramsToTarget = 0;
    for (const cut of cuts) {
      const base = Number(cut.start_weight_g);
      if (!(base > 0)) continue;
      const metrics = computeCutMetrics(cut, cut.logs);
      const weight = metrics.currentWeight;
      if (!(weight > 0)) continue;
      start += base;
      current += weight;
      minLoss += base * metrics.lossMin / 100;
      maxLoss += base * metrics.lossMax / 100;
      gramsToTarget += Math.max(0, weight - metrics.targetWeight);
    }
    if (!start) return { date, compactDate };
    const loss = start - current;
    const percent = Math.max(0, Math.min(100, minLoss ? loss / minLoss * 100 : 100));
    const grams = value => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);
    return {
      date, compactDate, percent, tone: weightProgressColor(loss / start * 100, minLoss / start * 100, maxLoss / start * 100),
      value: `${(loss / start * 100).toFixed(1)}%`,
      detail: `${grams(current)} / ${grams(start)} g`,
      remainingDetail: gramsToTarget > 0 ? `${Math.ceil(gramsToTarget)}g to target` : 'At target weight',
    };
  }
  const knownWeights = cuts.map(cut => getLatestCutWeight(cut, cut.logs)).filter(weight => weight > 0);
  const totalWeight = knownWeights.reduce((total, weight) => total + weight, 0);
  const totalWeightLabel = knownWeights.length === cuts.length ? 'total' : 'logged';
  if (zone === 'fermentation') {
    const now = Date.now();
    const timers = cuts.flatMap(cut => {
      const start = getFermentationStart(cut);
      if (!start) return [];
      const timing = computeFermentationInfo(cut, now);
      return [{ start: +start, end: +start + timing.targetHours * 3600000, timing }];
    }).sort((a, b) => a.end - b.end);
    const next = timers[0];
    if (!next) return { date, compactDate, totalWeight, totalWeightLabel, detail: 'Set a start time' };
    const due = timers.filter(timer => timer.end <= now).length;
    const nextDate = new Date(next.end);
    const checkDate = nextDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const checkTime = nextDate.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s(?=[ap]m$)/i, '');
    return {
      date, compactDate, totalWeight, totalWeightLabel, percent: next.timing.progressPct, tone: timerProgressColor(next.timing.progressPct, next.end < now),
      value: due ? `${due} due` : formatCompactFermentationTiming(next.timing.remainingHours),
      detail: `Check ${checkDate} ${checkTime}`,
    };
  }
  const today = todayIsoDate();
  const next = cuts.filter(cut => parseIsoDateOnly(cut.ready_date)).sort((a, b) => a.ready_date.localeCompare(b.ready_date)).at(-1);
  const labels = new Set(cuts.map(cut => normalizeFridgeStatus(cut.sheet_status)));
  const countdown = next ? computeFridgeScheduleInfo(next, today).countdownLabel : '';
  const readyDate = next ? formatShortDate(next.ready_date) : '';
  const percent = next ? fridgeProgress(next, today) : null;
  return {
    date, compactDate, value: labels.size === 1 ? [...labels][0] : 'EQ',
    totalWeight,
    totalWeightLabel,
    percent,
    tone: timerProgressColor(percent, next?.ready_date < today),
    countdown,
    readyDate,
    detail: next ? `${countdown} · Due ${readyDate}` : '',
  };
}
