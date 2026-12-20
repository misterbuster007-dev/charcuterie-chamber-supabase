import { computeFermentationInfo, computeCutMetrics, computeFridgeScheduleInfo, normalizeFridgeStatus, parseIsoDateOnly, todayIsoDate, WEIGHT_LOSS_ALERT_BUFFER } from './curingMath.js?v=batch-summary-1';

const RING_COLORS = {
  sky: 'var(--sky)',
  teal: 'var(--teal)',
  amber: 'var(--amber)',
  lime: 'var(--chamber-temperature)',
  emerald: 'var(--emerald)',
  rose: 'var(--rose)',
};

const progressPalette = {
  blue: [66, 165, 245],
  teal: [0, 188, 212],
  green: [76, 175, 80],
  yellow: [255, 193, 7],
  red: [244, 67, 54],
};

function blendProgress(from, to, fraction) {
  const ratio = Math.max(0, Math.min(1, fraction));
  return 'rgb(' + from.map((channel, index) => Math.round(channel + (to[index] - channel) * ratio)).join(', ') + ')';
}

export function weightProgressColor(loss, lower, upper) {
  const { blue, teal, green, yellow, red } = progressPalette;
  const tealAt = lower / 3;
  if (loss > upper + WEIGHT_LOSS_ALERT_BUFFER) return blendProgress(red, red, 0);
  if (loss > upper) return blendProgress(yellow, yellow, 0);
  if (loss < tealAt) return blendProgress(blue, teal, loss / tealAt);
  if (loss < lower) return blendProgress(teal, green, (loss - tealAt) / (lower - tealAt));
  if (lower === upper) return blendProgress(green, green, 0);
  return blendProgress(green, yellow, (loss - lower) / (upper - lower));
}

export function timerProgressColor(percent, overdue) {
  const { blue, teal, green, red } = progressPalette;
  if (overdue) return blendProgress(red, red, 0);
  if (percent == null) return 'sky';
  if (percent < 80) return blendProgress(blue, teal, percent / 80);
  return blendProgress(teal, green, (percent - 80) / 20);
}

function progressColor(tone) {
  return RING_COLORS[tone] || tone || RING_COLORS.sky;
}

export function progressPill(label, tone) {
  return `<span class="pill-badge progress-pill" style="--progress-color:${progressColor(tone)}">${label}</span>`;
}

function computeCompletionPct(cut, m, ferment = null) {
  if (ferment) {
    return Math.floor(Math.min(100, Math.max(0, Number(ferment.progressPct) || 0)));
  }
  const minPct = m.lossMin > 0 ? m.lossMin : Number(cut?.target_min_pct) || 30;
  const loss = Math.max(0, Number(m?.lossPct) || 0);
  if (minPct <= 0) return 0;
  return Math.floor(Math.min(100, (loss / minPct) * 100));
}

export function renderProgressRing(pct, color = 'sky', label = '') {
  const r = 13;
  const c = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, Number(pct) || 0));
  const offset = c - (clamped / 100) * c;
  const stroke = progressColor(color);

  return `
    <div class="ring-overlay" style="--ring-accent:${stroke}" aria-hidden="true">
      <svg class="ring-svg" viewBox="0 0 32 32">
        <circle cx="16" cy="16" r="${r}" fill="var(--bg-card)" stroke="var(--border)" stroke-width="2.25"/>
        <circle cx="16" cy="16" r="${r}" fill="none" stroke="${stroke}" stroke-width="2.25"
          stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" stroke-linecap="round"/>
      </svg>
      ${label ? `<span class="ring-label">${label}</span>` : ''}
    </div>
  `;
}

export function formatCompactFermentationTiming(hours) {
  if (hours == null) return 'No start';
  if (hours > -1 / 60 && hours <= 0) return 'Check due';
  if (hours < 0) {
    const past = -hours;
    if (past < 1) return `${Math.max(1, Math.floor(past * 60))}m past`;
    const elapsed = Math.floor(past);
    const days = Math.floor(elapsed / 24);
    return days ? `${days}d ${elapsed % 24}h past` : `${elapsed}h past`;
  }
  const rounded = Math.ceil(hours);
  const days = Math.floor(rounded / 24);
  const remainder = rounded % 24;
  return days ? `~${days}d${remainder ? ` ${remainder}h` : ''}` : `~${remainder}h`;
}

export function fridgeProgress(cut, today = todayIsoDate()) {
  const start = parseIsoDateOnly(cut.start_date);
  const end = parseIsoDateOnly(cut.ready_date);
  if (!start || !end || end < start) return null;
  const now = parseIsoDateOnly(today);
  if (now >= end) return 100;
  if (now <= start) return 0;
  return (now - start) / (end - start) * 100;
}

export function singleCutProgress(cut, zone) {
  if (zone === 'fridge') {
    const sched = computeFridgeScheduleInfo(cut);
    const percent = fridgeProgress(cut);
    return {
      sched,
      statusLabel: normalizeFridgeStatus(cut.sheet_status),
      percent,
      tone: timerProgressColor(percent, sched.daysRemaining < 0),
    };
  }
  const m = computeCutMetrics(cut, cut.logs);
  const ferment = zone === 'fermentation' ? computeFermentationInfo(cut) : null;
  const tone = ferment ? timerProgressColor(ferment.remainingHours == null ? null : ferment.progressPct, ferment.overdueHours > 0)
    : weightProgressColor(m.lossPct, m.lossMin, m.lossMax);
  const completionPct = ferment?.remainingHours === null ? null : computeCompletionPct(cut, m, ferment);
  const stageValue = ferment ? formatCompactFermentationTiming(ferment.remainingHours == null ? null : ferment.remainingHours - ferment.overdueHours) : `${m.lossPct.toFixed(1)}%`;
  return { m, ferment, tone, completionPct, stageValue };
}

export function renderListProgress(percent, tone, zone) {
  if (percent == null) return '';
  const label = zone === 'fridge' ? 'EQ progress' : zone === 'fermentation' ? 'Fermentation progress' : 'Curing progress';
  return `<progress class="batch-card-progress" aria-label="${label}" max="100" value="${percent}" style="--batch-progress-color:${progressColor(tone)}"></progress>`;
}
