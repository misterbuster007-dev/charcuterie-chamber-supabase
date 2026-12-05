import { CUT_PRESET_GROUPS, getCutArtwork } from './cutArtwork.js';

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

export function normalizeVoiceName(value) {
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

function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

function nameScore(name, target) {
  if (!name) return 1;
  if (name === target) return 100;
  const words = name.split(' ');
  const candidateWords = target.split(' ');
  const numbers = tokens => tokens.filter(token => /\d/.test(token));
  if (numbers(words).some(token => !numbers(candidateWords).includes(token))) return 0;
  if (` ${target} `.includes(` ${name} `)) return 80;
  if (words.every(word => candidateWords.includes(word))) return 70;
  const letters = words.filter(word => !/\d/.test(word));
  if (!letters.length) return 0;
  // Speech recognition can split one cut name into multiple words.
  const joined = letters.join('').replace(/ph/g, 'f').replace(/([a-z])\1/g, '$1');
  if (joined.length >= 5) {
    for (let start = 0; start < candidateWords.length; start++) {
      let segment = '';
      for (let end = start; end < Math.min(candidateWords.length, start + letters.length + 1); end++) {
        if (/\d/.test(candidateWords[end])) break;
        segment += candidateWords[end];
        const folded = segment.replace(/ph/g, 'f').replace(/([a-z])\1/g, '$1');
        if (distance(joined, folded) <= (joined.length >= 8 ? 2 : 1)) return 50;
      }
    }
  }
  const matched = new Set();
  for (const word of letters) {
    let best = -1;
    let edits = Infinity;
    for (const [index, candidate] of candidateWords.entries()) {
      if (matched.has(index) || /\d/.test(candidate)) continue;
      const score = distance(word, candidate);
      if (score < edits) { best = index; edits = score; }
    }
    if (edits > (word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0)) return 0;
    matched.add(best);
  }
  return 50;
}

export function resolveVoicePreset(name) {
  const normalized = normalizeVoiceName(name);
  const presets = CUT_PRESET_GROUPS.flatMap(([, cuts]) => cuts);
  const exact = presets.find(([label]) => normalizeVoiceName(label) === normalized);
  const possible = exact ? [exact] : presets.filter(([label]) => nameScore(normalized, normalizeVoiceName(label)) >= 50);
  if (possible.length !== 1) return null;
  const [label, category] = possible[0];
  return { name: label, zone: category === 'salami' ? 'fermentation' : 'fridge',
    cutType: `artwork:${getCutArtwork(category, label).artwork}` };
}

function narrowCandidates(candidates, { cutName, startingWeightG, currentWeightG, referenceWeightG, cutId, cutZone } = {}) {
  const name = normalizeVoiceName(cutName);
  const ranked = candidates.filter(cut => {
    if (cutId && cut.id !== cutId) return false;
    if (cutZone && cut.zone !== cutZone) return false;
    const starting = Number(cut.start_weight_g) || Number(cut.green_weight_g);
    const current = Number(cut.current_weight_g);
    const matches = (weight, target) => Number.isFinite(weight) && Math.abs(weight - target) < 0.5;
    if (startingWeightG != null && !matches(starting, startingWeightG)) return false;
    if (currentWeightG != null && !matches(current, currentWeightG)) return false;
    if (referenceWeightG != null && !matches(starting, referenceWeightG) && !matches(current, referenceWeightG)) return false;
    return true;
  }).map(cut => ({ cut, score: nameScore(name, normalizeVoiceName(cut.name)) }))
    .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
  // An unnumbered name can refer to any piece with that shared name.
  const best = ranked[0]?.score;
  const minimum = best === 100 ? (/\d/.test(name) ? 100 : 70) : 1;
  return ranked.filter(({ score }) => score >= minimum).map(({ cut }) => cut);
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
  if (intent.type === 'cut_status') {
    return resolveCandidates({ type: intent.type }, narrowCandidates(candidates, intent), candidates);
  }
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
