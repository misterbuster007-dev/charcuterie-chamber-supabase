function normalizeName(value) {
  return String(value || '').normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .trim();
}

function narrowCandidates(candidates, { cutName, startingWeightG, cutId } = {}) {
  const name = normalizeName(cutName);
  return candidates.filter(cut => {
    if (cutId && cut.id !== cutId) return false;
    if (startingWeightG != null && Number(cut.start_weight_g) !== startingWeightG) return false;
    return !name || ` ${normalizeName(cut.name)} `.includes(` ${name} `);
  });
}

function resolveCandidates(action, candidates, eligibleCuts) {
  return {
    action,
    candidates,
    eligibleCuts,
    stage: candidates.length === 1 ? 'confirm' : 'identify-cut',
    cutId: candidates.length === 1 ? candidates[0].id : null,
  };
}

export function beginVoiceAction(intent, cuts) {
  const candidates = cuts.filter(cut => cut.status === 'active');
  if (intent.type === 'log_weight') {
    if (!Number.isFinite(intent.weightG) || intent.weightG <= 0) {
      throw new Error('A positive new weight is required.');
    }
    return resolveCandidates({ type: intent.type, weightG: intent.weightG, date: intent.date || null },
      narrowCandidates(candidates, intent), candidates);
  }
  if (intent.type === 'move_cut') {
    if (!['fridge', 'curing', 'fermentation'].includes(intent.zone)) {
      throw new Error('A valid destination chamber is required.');
    }
    const eligible = candidates.filter(cut => cut.zone !== intent.zone);
    return resolveCandidates({ type: intent.type, zone: intent.zone }, narrowCandidates(eligible, intent), eligible);
  }
  throw new Error('That voice action is not supported.');
}

export function clarifyVoiceCut(pending, clarification) {
  if (pending.stage !== 'identify-cut') return pending;
  const source = pending.candidates.length ? pending.candidates : pending.eligibleCuts;
  const matches = narrowCandidates(source, clarification);
  if (!matches.length) return { ...pending, noMatch: true };
  return resolveCandidates(pending.action, matches, pending.eligibleCuts);
}
