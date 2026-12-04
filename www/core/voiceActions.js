const spokenDigits = {
  zero: '0', one: '1', two: '2', three: '3', four: '4',
  five: '5', six: '6', seven: '7', eight: '8', nine: '9',
};
const spokenNumbers = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const digitWord = '(?:one|two|three|four|five|six|seven|eight|nine)';
const numberWord = Object.keys(spokenNumbers).join('|');
const belowHundred = `(?:(?:${numberWord})(?: ${digitWord})?|${digitWord})`;
const cardinalWords = new RegExp(
  `\\b(?:${digitWord} hundred(?:(?: and)? ${belowHundred})?|(?:${numberWord})(?: ${digitWord})?)\\b`, 'g',
);

function digitsFromWords(phrase) {
  let total = 0;
  for (const word of phrase.split(' ')) {
    if (word === 'hundred') total *= 100;
    else total += spokenNumbers[word] ?? Number(spokenDigits[word] || 0);
  }
  return String(total);
}

function normalizeName(value) {
  return String(value || '').normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .trim()
    .replace(/\b(?:copa|copas|kopa|koppas?|copy|copper|coppas)\b/g, 'coppa')
    .replace(/\b(?:salame|salames|salamis)\b/g, 'salami')
    .replace(/\bmilano salami\b/g, 'salami milano')
    .replace(/\b(?:tenderline|tender line)\b/g, 'tenderloin')
    .replace(cardinalWords, digitsFromWords)
    .replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine)\b/g, word => spokenDigits[word])
    .replace(/\b\d+(?: +\d+)+\b/g, digits => digits.replaceAll(' ', ''));
}

function narrowCandidates(candidates, { cutName, startingWeightG, currentWeightG, referenceWeightG, cutId } = {}) {
  const name = normalizeName(cutName);
  return candidates.filter(cut => {
    if (cutId && cut.id !== cutId) return false;
    const starting = Number(cut.start_weight_g);
    const current = Number(cut.current_weight_g);
    const matches = (weight, target) => Number.isFinite(weight) && Math.abs(weight - target) < 0.5;
    if (startingWeightG != null && !matches(starting, startingWeightG)) return false;
    if (currentWeightG != null && !matches(current, currentWeightG)) return false;
    if (referenceWeightG != null && !matches(starting, referenceWeightG) && !matches(current, referenceWeightG)) return false;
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
