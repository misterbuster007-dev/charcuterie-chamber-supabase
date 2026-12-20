export const WEIGHT_LOSS_ALERT_BUFFER = 1;

// Shared charcuterie math, schedule helpers, and equilibrium cure calculator (metric: g, %, °C, % RH)

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatOffsetIsoDate(offsetDays = 0, baseDate = new Date()) {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + Number(offsetDays || 0));
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function todayIsoDate() {
  return formatOffsetIsoDate(0);
}

export function nowIsoTimestamp(offsetHours = 0) {
  const now = new Date(Date.now() + Number(offsetHours || 0) * 3600000);
  return now.toISOString();
}

export function parseDateFlexible(raw) {
  if (!raw) return null;
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}[T\s].*(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(str)) {
    const iso = str.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const isoFull = str.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (isoFull) {
    return new Date(
      Number(isoFull[1]),
      Number(isoFull[2]) - 1,
      Number(isoFull[3]),
      Number(isoFull[4]),
      Number(isoFull[5]),
      Number(isoFull[6] || 0)
    );
  }
  const dateOnly = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 8, 0, 0);
  }
  const parsed = new Date(str);
  return isNaN(parsed.getTime()) ? null : parsed;
}

export function getFermentationStart(cut) {
  return parseDateFlexible(
    cut?.fermentation_started_at ||
    cut?.fermentationStartedAt ||
    cut?.last_fermentation_started_at ||
    cut?.lastFermentationStartedAt,
  );
}

export function parseIsoDateOnly(dateStr) {
  if (!dateStr) return null;
  const m = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function formatShortSlashedDate(dateObj) {
  if (!(dateObj instanceof Date) || isNaN(dateObj.getTime())) return '';
  return `${pad2(dateObj.getDate())}/${pad2(dateObj.getMonth() + 1)}/${String(dateObj.getFullYear()).slice(-2)}`;
}

export function formatShortDateTime(dateObj) {
  if (!(dateObj instanceof Date) || isNaN(dateObj.getTime())) return '—';
  return dateObj.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatCureMethodName(method) {
  const m = String(method || '').toLowerCase();
  if (m === 'wet_brine') return 'Wet Brine';
  if (m === 'dry_cure') return 'Dry Salt Cure';
  return 'EQ Vacuum';
}

export function normalizeFridgeStatus(rawStatus) {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s.includes('post') || s === 'eq_post_cure') return 'Post-Cure EQ';
  if (s.includes('mid') || s === 'eq_mid_cure') return 'Mid-Cure EQ';
  return 'Fridge Curing';
}

export function normalizeCutSilhouette(rawType, name = '') {
  const t = String(rawType || '').trim().toLowerCase();
  if (t === 'fish' || t === 'salmon') return 'fish';
  if (t === 'tenderloin') return 'tenderloin';
  if (t === 'pork_leg' || t === 'pork-leg' || t === 'leg') return 'pork_leg';
  if (t === 'salami') return 'salami';
  if (t === 'coppa' || t === 'whole_muscle' || t === 'whole-muscle') return 'coppa';

  const n = String(name || '').toLowerCase();
  if (
    n.includes('salmon') ||
    n.includes('fish') ||
    n.includes('trout') ||
    n.includes('tuna') ||
    n.includes('swordfish') ||
    n.includes('mackerel') ||
    n.includes('gravlax')
  ) {
    return 'fish';
  }
  if (n.includes('tenderloin') || n.includes('lonza') || n.includes('lamb loin') || n.includes('chicken roll')) {
    return 'tenderloin';
  }
  if (n.includes('leg') || n.includes('ham') || n.includes('speck') || n.includes('bresaola')) {
    return 'pork_leg';
  }
  if (
    n.includes('salami') ||
    n.includes('stick') ||
    n.includes('soppressata') ||
    n.includes('finocchiona') ||
    n.includes('chorizo') ||
    n.includes('saucisson') ||
    n.includes('fuet') ||
    n.includes('cacciatore') ||
    n.includes('landjäger')
  ) {
    return 'salami';
  }
  return 'coppa';
}

export function isInitialWeightLog(log) {
  const note = log?.note;
  return note === 'Initial weight logged'
    || note === 'Initial hang weight'
    || note === 'Initial fermentation weight'
    || /^Hung after (eq_vacuum|dry_cure|wet_brine|EQ cure)$/.test(note || '');
}

export function currentBaselineLog(cut, logs = []) {
  const start = cut?.chamber_start_date || (cut?.zone !== 'fridge' ? cut?.start_date : null);
  return start ? logs.findLast(log => log.logged_date === start && isInitialWeightLog(log)) : undefined;
}

export function hasCuringBaseline(cut) {
  if (!(Number(cut.start_weight_g) > 0) || cut.zone === 'fermentation') return false;
  if (cut.zone === 'curing') return Boolean(cut.chamber_start_date || cut.start_date);
  if (!cut.chamber_start_date) return false;
  const baseline = currentBaselineLog(cut, cut.logs);
  if (baseline?.note === 'Initial fermentation weight') return false;
  if (baseline?.note === 'Initial hang weight' || /^Hung after /.test(baseline?.note || '')) return true;
  return cut.last_fermentation_started_at?.slice(0, 10) !== cut.chamber_start_date;
}

export function isCuringReturn(cut) {
  if (cut.zone !== 'fridge' && cut.status !== 'completed') return false;
  const rest = getCutEqRests(cut).find(entry => !entry.returned);
  if (rest?.from_zone === 'curing') return Number(cut.start_weight_g) > 0;
  if (rest?.from_zone === 'fermentation') return false;
  return hasCuringBaseline(cut);
}

export function canEnterPostCureEq(cut) {
  if (!cut || cut.eq_only || !hasCuringBaseline(cut)) return false;
  const { lossPct, lossMin } = computeCutMetrics(cut, cut.logs);
  return lossPct >= lossMin;
}

export function suggestedWeighInDate(cut, metrics) {
  if (cut.zone !== 'curing' || metrics.lossPct >= metrics.lossMin) return null;
  const logged = cut.logs?.at(-1)?.logged_date || cut.chamber_start_date || cut.start_date;
  const returned = getCutEqRests(cut).map(rest => rest.returned).filter(Boolean).sort().at(-1);
  if (parseIsoDateOnly(cut.next_weigh_in_date) && (!returned || cut.next_weigh_in_date > returned)) {
    return cut.next_weigh_in_date;
  }
  const anchor = parseIsoDateOnly(returned && (!logged || returned > logged) ? returned : logged);
  if (!anchor) return null;
  const trend = metrics.ratePctPerDay > 0 && (cut.logs?.length ?? 0) > 1;
  const daysToRange = (metrics.lossMin - metrics.lossPct) / metrics.ratePctPerDay;
  return formatOffsetIsoDate(!trend ? 4 : daysToRange <= 2 ? 1 : daysToRange <= 7 ? 2 : 5, anchor);
}

export function getLatestCutWeight(cut, logs = []) {
  if (Array.isArray(logs) && logs.length > 0) {
    let latest = logs[0];
    for (let i = 1; i < logs.length; i++) {
      const log = logs[i];
      const dateOrder = String(log.logged_date || log.date || '').localeCompare(String(latest.logged_date || latest.date || ''));
      if (dateOrder > 0 || (dateOrder === 0 && String(log.created_at || '').localeCompare(String(latest.created_at || '')) >= 0)) {
        latest = log;
      }
    }
    const baseline = currentBaselineLog(cut, [latest]);
    const storedStart = Number(cut?.start_weight_g);
    const lastW = latest === baseline && storedStart > 0
      ? storedStart : Number(latest.weight_g ?? latest.weightGrams);
    if (!isNaN(lastW) && lastW > 0) return lastW;
  }

  if (Array.isArray(cut?.history) && cut.history.length > 0) {
    const lastHistW = Number(cut.history[cut.history.length - 1].weightGrams ?? cut.history[cut.history.length - 1].weight_g);
    if (!isNaN(lastHistW) && lastHistW > 0) return lastHistW;
  }

  const currW = Number(cut?.current_weight_g ?? cut?.currentWeight);
  if (!isNaN(currW) && currW > 0) return currW;

  const greenW = Number(cut?.green_weight_g ?? cut?.greenWeightGrams);
  if (!isNaN(greenW) && greenW > 0) return greenW;

  return Number(cut?.start_weight_g ?? cut?.startWeight) || 0;
}

export function getCutEqRests(cut) {
  const rests = cut?.eq_rests ?? [];
  if (cut?.zone !== 'fridge' || normalizeFridgeStatus(cut.sheet_status) !== 'Mid-Cure EQ') return rests;
  return rests.map(rest => {
    if (rest.returned) return rest;
    const started = cut.start_date || rest.started;
    const oldDate = parseIsoDateOnly(rest.started);
    const newDate = parseIsoDateOnly(started);
    const shift = oldDate && newDate ? Math.round((oldDate - newDate) / 86400000) : 0;
    return {
      ...rest, started, scheduled: cut.ready_date || rest.scheduled,
      remaining_days: rest.remaining_days > 0 ? Math.max(0, rest.remaining_days + shift) : rest.remaining_days,
    };
  });
}

export function getInitialCuringForecast(cut, scheduledStart = null) {
  if (cut?.eq_only || cut?.status === 'completed') return null;
  const start = scheduledStart ?? parseIsoDateOnly(cut?.chamber_start_date || cut?.start_date || cut?.startDate);
  const weight = Number(cut?.zone === 'fridge' && scheduledStart
    ? cut.green_weight_g || cut.current_weight_g
    : cut?.start_weight_g || cut?.startWeight);
  if (!(start instanceof Date) || !Number.isFinite(start.getTime()) || !(weight > 0) || !Number.isFinite(weight)) return null;
  const days = weight < 500 ? 7 : weight < 750 ? 14 : weight < 1000 ? 28 : 56;
  return parseIsoDateOnly(formatOffsetIsoDate(days, start));
}

export function computeCutMetrics(cut, logs = []) {
  const start = Number(cut?.start_weight_g ?? cut?.startWeight) || 1;
  const curr = getLatestCutWeight(cut, logs);
  const lostGrams = +(start - curr).toFixed(1);
  const lossPct = (lostGrams / start) * 100;
  const clampedLoss = Math.max(0, lossPct);

  const lossMin = Number(cut?.target_min_pct ?? cut?.targetLossMin ?? 30);
  const lossMax = Number(cut?.target_max_pct ?? cut?.targetLossMax ?? 35);
  const targetLossPct = +((lossMin + lossMax) / 2).toFixed(1);
  const targetWeight = +(start * (1 - targetLossPct / 100)).toFixed(1);

  const weightAtMaxLoss = +(start * (1 - Math.max(lossMin, lossMax) / 100)).toFixed(1);
  const weightAtMinLoss = +(start * (1 - Math.min(lossMin, lossMax) / 100)).toFixed(1);

  const remainingGrams = Math.max(0, +(curr - targetWeight).toFixed(1));
  const progressPct = Math.min(100, Math.max(0, (clampedLoss / Math.max(0.1, targetLossPct)) * 100));

  const sortedLogs = Array.isArray(logs)
    ? [...logs].sort((a, b) => String(a.logged_date || '').localeCompare(String(b.logged_date || '')))
    : [];
  const lastLogDateStr = sortedLogs.length
    ? sortedLogs[sortedLogs.length - 1].logged_date
    : (cut?.start_date || cut?.startDate || '');

  const sDate = parseIsoDateOnly(cut?.chamber_start_date || cut?.start_date || cut?.startDate);
  const lDate = parseIsoDateOnly(lastLogDateStr || cut?.start_date || cut?.startDate);
  const elapsedDays = sDate && lDate ? Math.max(0, Math.round((lDate - sDate) / 86400000)) : 0;
  const rests = getCutEqRests(cut);
  const lastRest = rests.at(-1);
  const restEnd = parseIsoDateOnly(lastRest?.returned || lastRest?.scheduled);
  const resume = restEnd && (!lDate || restEnd > lDate) ? restEnd : lDate;
  const pausedDays = rests.reduce((total, rest) => {
    const entered = parseIsoDateOnly(rest.started);
    const returned = parseIsoDateOnly(rest.returned || rest.scheduled);
    if (!entered || !returned || !sDate || !lDate) return total;
    return total + Math.max(0, Math.round((Math.min(lDate, returned) - Math.max(sDate, entered)) / 86400000));
  }, 0);
  const activeDays = elapsedDays - pausedDays;
  const ratePctPerDay = activeDays >= 1 && lossPct > 0 ? lossPct / activeDays : 0;
  const remainingPct = Math.max(0, targetLossPct - lossPct);

  let estFinishText = 'Pending';
  let expectedFullDateText = 'Pending (>1d loss rate)';
  let estDaysLeft = null;
  let estFinishDate = null;
  let estimateIsRough = false;

  if (remainingPct <= 0) {
    estFinishText = 'Ready';
    expectedFullDateText = lDate ? formatShortSlashedDate(lDate) : 'Target reached';
    estDaysLeft = 0;
    estFinishDate = lDate;
  } else if (lastRest?.remaining_days > 0 && restEnd && (!lDate || restEnd >= lDate)) {
    estDaysLeft = lastRest.remaining_days;
    estFinishDate = new Date(resume.getFullYear(), resume.getMonth(), resume.getDate() + estDaysLeft);
    estimateIsRough = ratePctPerDay <= 0;
    expectedFullDateText = formatShortSlashedDate(estFinishDate);
    estFinishText = expectedFullDateText + ' (~' + estDaysLeft + 'd curing)';
  } else if (ratePctPerDay > 0 && lDate) {
    estDaysLeft = Math.max(1, Math.round(remainingPct / ratePctPerDay));
    const estDate = new Date(resume.getFullYear(), resume.getMonth(), resume.getDate() + estDaysLeft);
    estFinishDate = estDate;
    const shortDate = formatShortSlashedDate(estDate);
    expectedFullDateText = shortDate;
    estFinishText = `${shortDate} (~${estDaysLeft}d)`;
  } else if (cut?.zone === 'curing') {
    const initialForecast = getInitialCuringForecast(cut);
    if (initialForecast) {
      const restDays = rests.reduce((total, rest) => {
        const entered = parseIsoDateOnly(rest.started);
        const end = parseIsoDateOnly(rest.returned || rest.scheduled);
        if (!entered || !end) return total;
        return total + Math.max(0, Math.round((end - entered) / 86400000));
      }, 0);
      estFinishDate = parseIsoDateOnly(formatOffsetIsoDate(restDays, initialForecast));
      if (restEnd && resume && estFinishDate <= resume && sDate) {
        const roughDays = Math.max(1, Math.round((initialForecast - sDate) / 86400000));
        estFinishDate = parseIsoDateOnly(formatOffsetIsoDate(roughDays, resume));
      }
      estimateIsRough = true;
      expectedFullDateText = formatShortSlashedDate(estFinishDate);
      estFinishText = expectedFullDateText + ' (rough estimate)';
    }
  }

  const zone = cut?.zone || 'curing';
  let statusColor = 'amber';
  let statusText = zone === 'fermentation' ? 'Fermentation' : 'Curing';

  const upperLoss = Math.max(lossMin, lossMax);
  if (clampedLoss >= Math.min(lossMin, lossMax) && clampedLoss <= upperLoss) {
    statusColor = 'emerald';
    statusText = 'Target Window Ready';
  } else if (lossPct > upperLoss + WEIGHT_LOSS_ALERT_BUFFER) {
    statusColor = 'rose';
    statusText = 'Over-Dried';
  } else if (lossPct > upperLoss) {
    statusText = 'Above target';
  } else if (zone !== 'fermentation' && clampedLoss > 0) {
    statusColor = 'sky';
    statusText = 'Curing';
  }

  return {
    currentWeight: curr,
    lostGrams,
    lossPct,
    clampedLoss,
    lossMin: Math.min(lossMin, lossMax),
    lossMax: Math.max(lossMin, lossMax),
    targetLossPct,
    targetWeight,
    weightAtMaxLoss,
    weightAtMinLoss,
    remainingGrams,
    elapsedDays,
    ratePctPerDay,
    estDaysLeft,
    estFinishDate,
    estimateIsRough,
    expectedFullDateText,
    estFinishText,
    progressPct,
    statusColor,
    statusText,
  };
}

export function computeFridgeScheduleInfo(cut, refIsoDate = todayIsoDate()) {
  const readyObj = parseIsoDateOnly(cut?.ready_date ?? cut?.readyDate);
  const todayObj = parseIsoDateOnly(refIsoDate);

  if (!readyObj || !todayObj) {
    return { daysRemaining: null, countdownLabel: 'EQ Active', tone: 'sky' };
  }

  const daysRemaining = Math.round((readyObj - todayObj) / 86400000);
  if (daysRemaining > 0) {
    return { daysRemaining, countdownLabel: `${daysRemaining}d left`, tone: 'sky' };
  }
  if (daysRemaining === 0) {
    return { daysRemaining: 0, countdownLabel: 'Ready today', tone: 'emerald' };
  }
  return { daysRemaining, countdownLabel: `+${Math.abs(daysRemaining)}d past`, tone: 'amber' };
}

export function getProgressTone(progressPct) {
  if (progressPct >= 100) return 'emerald';
  if (progressPct >= 70) return 'amber';
  if (progressPct >= 25) return 'teal';
  return 'sky';
}

export function computeFermentationInfo(cut, nowMs = Date.now()) {
  if ((cut?.zone || "") !== "fermentation") return null;
  const targetHours = Math.max(1, Number(cut?.fermentation_target_hours ?? cut?.fermentationTargetHours ?? 48) || 48);
  const startObj = getFermentationStart(cut);
  if (!startObj) {
    return {
      elapsedHours: 0,
      remainingHours: null,
      overdueHours: 0,
      targetHours,
      progressPct: 0,
      startedText: "—",
      endDateText: "—",
      window48hText: "—",
      window72hText: "—",
      badgeText: `0% · 0.0h / ${targetHours}h`,
      checkLabel: 'No start time',
      statusLabel: "Fermentation — awaiting start",
      tone: getProgressTone(0),
    };
  }

  const elapsedHours = Math.max(0, (nowMs - startObj.getTime()) / 3600000);
  const progressPct = Math.min(100, Math.max(0, (elapsedHours / targetHours) * 100));
  const endObj = new Date(startObj.getTime() + targetHours * 3600000);
  const date48 = new Date(startObj.getTime() + 48 * 3600000);
  const date72 = new Date(startObj.getTime() + 72 * 3600000);
  const remainingHours = Math.max(0, targetHours - elapsedHours);
  const overdueHours = Math.max(0, elapsedHours - targetHours);

  let statusLabel = `Fermentation · ${remainingHours.toFixed(1)}h left (${targetHours}h target)`;

  if (elapsedHours >= targetHours) {
    statusLabel = `Fermentation target reached (${targetHours}h)`;
  }

  return {
    elapsedHours,
    remainingHours,
    overdueHours,
    targetHours,
    progressPct,
    startedText: formatShortDateTime(startObj),
    endDateText: formatShortDateTime(endObj),
    window48hText: formatShortDateTime(date48),
    window72hText: formatShortDateTime(date72),
    badgeText: `${Math.round(progressPct)}% · ${elapsedHours.toFixed(1)}h / ${targetHours}h`,
    checkLabel: overdueHours >= 1 ? `Check due ${Math.floor(overdueHours)}h ago`
      : overdueHours >= 1 / 60 ? `Check due ${Math.floor(overdueHours * 60)}m ago`
      : remainingHours === 0 ? 'Check due' : `Check in ${Math.ceil(remainingHours)}h`,
    statusLabel,
    tone: overdueHours >= 1 / 60 ? 'rose' : remainingHours === 0 ? 'amber' : getProgressTone(progressPct),
  };
}

export function computeEquilibriumCureGrams({
  meatGrams = 0,
  waterGrams = 0,
  saltPct = 2.5,
  curePct = 0.25,
  sugarPct = 0.5,
}) {
  const meatG = Math.max(0, Number(meatGrams) || 0);
  const waterG = Math.max(0, Number(waterGrams) || 0);
  const totalMassG = +(meatG + waterG).toFixed(1);
  const saltG = +((totalMassG * (Number(saltPct) || 0)) / 100).toFixed(1);
  const cureG = +((totalMassG * (Number(curePct) || 0)) / 100).toFixed(2);
  const sugarG = +((totalMassG * (Number(sugarPct) || 0)) / 100).toFixed(1);
  const totalMixG = +(saltG + cureG + sugarG).toFixed(2);

  return {
    meatG,
    waterG,
    totalMassG,
    saltG,
    cureG,
    sugarG,
    totalMixG,
  };
}
