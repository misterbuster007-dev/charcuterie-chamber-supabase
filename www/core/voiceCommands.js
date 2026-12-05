const weightPattern = String.raw`(\d+(?:[.,]\d+)?)\s*(kilograms?|kilos?|kgs?|grams?|g)?`;
const startingPattern = String.raw`(?:that\s+)?(?:started\s+(?:at|as|with)|(?:with\s+)?starting\s+weight(?:\s+(?:of|was))?)\s+${weightPattern}`;
const logPattern = new RegExp(
  String.raw`^(?:log|lock|logger|record)\s+${weightPattern}\s+(?:(?:for|four|4|on)\s+)?(.+)$`, 'i',
);
const namedLogPattern = new RegExp(
  String.raw`^(?:log|lock|logger|record)\s+(.+?)\s+(?:to|at|as)\s+${weightPattern}$`, 'i',
);
const cutThenWeight = new RegExp(
  String.raw`^(?:(?:log|lock|logger|record)\s+)?([\p{L}][\p{L}\p{N} '\-]*?)\s+${weightPattern}$`, 'iu',
);
const originalThenNew = new RegExp(
  String.raw`^(.+?)\s+${startingPattern}\s*[,.;]?\s*(?:is\s+now|now\s+is|now|is)\s+${weightPattern}$`, 'i',
);
const startingWeightFirst = new RegExp(
  String.raw`^${weightPattern}\s+(.+?)\s*[,.;]?\s+(?:is\s+now|now\s+is|now|is)\s+${weightPattern}$`, 'i',
);
const namedWeightUpdate = new RegExp(
  String.raw`^(?:(?:log|lock|logger|record)\s+)?([\p{L}][\p{L}\p{N} '\-]*?)\s+(?:is\s+now|now\s+weighs|currently\s+weighs|weighs\s+now)\s+${weightPattern}$`, 'iu',
);
const namedWeightMissing = /^(?:(?:log|lock|logger|record)\s+)?([\p{L}][\p{L}\p{N} '\-]*?)\s+(?:is now|now weighs|currently weighs|weighs now)$/iu;
const missingNewWeight = new RegExp(String.raw`^(.+?)\s+${startingPattern}\s+(?:is(?:\s+now)?|now)$`, 'i');
const newWeightReply = new RegExp(String.raw`^(?:now\s+|is\s+)?${weightPattern}$`, 'i');
const weightReferenceFirst = new RegExp(String.raw`^${weightPattern}\s+([\p{L}][\p{L}\p{N} '\-]*)$`, 'iu');
const currentWeightReference = new RegExp(
  String.raw`^(?:(?:the one (?:that )?)|((?!currently\b|current\b|weighs\b|now\b).+?)\s+)?(?:currently\s+weighs|current(?:\s+weight)?(?:\s+is)?|weighs|now\s+weighs)\s+${weightPattern}$`, 'iu',
);
const originalAtEnd = new RegExp(String.raw`^(.+?)\s+${startingPattern}$`, 'i');
const clarificationPattern = new RegExp(
  String.raw`^(?:the one (?:that )?)?${startingPattern}$`, 'i',
);
const shorterWeightReference = new RegExp(String.raw`^(?:the\s+)?(\d+(?:[.,]\d+)?)[\s-]*(kilograms?|kilos?|kgs?|grams?|g)?\s+one$`, 'i');
const logWeightOnly = new RegExp(String.raw`^(?:log|lock|logger|record)\s+${weightPattern}$`, 'i');
const logNameOnly = /^(?:log|lock|logger|record)\s+(?:(?:the\s+)?weight\s+(?:for|of)\s+)?([\p{L}][\p{L}\p{N} '\-]*)$/iu;
const chamberNames = 'eq fridge|fridge|curing|fermentation';
const chamberReply = new RegExp(`^(?:the one )?(?:in|from|on) (?:the )?(${chamberNames})(?: chamber)?$`, 'i');
const cutStatus = /^(?:(?:what(?:'s| is) (?:the )?)?(?:status|current weight|weight) (?:of|for)|where(?:'s| is)|check) (.+)$/i;
const askWeight = /^how much does (.+?) weigh$/i;
const movePattern = /^(?:(?:move|transfer)\s+)?(.+?)\s+to\s+(?:the\s+)?(eq fridge|fridge|curing|fermentation)(?:\s+chamber)?$/i;
const dictatedMovePattern = /^(?:move|transfer)\s+(.+?)\s+(?:2|two|too)\s+(?:the\s+)?(eq fridge|fridge|curing|fermentation)(?:\s+chamber)?$/i;
const unnamedMovePattern = /^(?:(?:move|transfer)\s+(?:to|2|two|too)|to)\s+(?:the\s+)?(eq fridge|fridge|curing|fermentation)(?:\s+chamber)?$/i;
const createPrefix = /^(?:create|add|start|new)(?:\s+(?:a|an))?(?:\s+new)?(?:\s+cut\b)?(?:\s+(?:called|named))?(?:\s+|$)/i;
const createZone = /\s+(?:in|into|to)\s+(?:the\s+)?(eq fridge|fridge|curing|fermentation)(?:\s+chamber)?$/i;
const createWeight = new RegExp(String.raw`^(.+?)\s+(?:(?:with\s+)?(?:(?:a\s+)?starting weight(?:\s+of)?|weight(?:\s+of)?|weighing|at)\s+|\(?)(${weightPattern})\)?$`, 'i');
const smallNumbers = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const weightWords = [...smallNumbers, ...Object.keys(tens), 'hundred', 'thousand', 'and', 'point'];
const spokenWeight = new RegExp(`\\b((?:(?:${weightWords.join('|')})[ -]+)*?(?:${weightWords.filter(word => word !== 'and' && word !== 'point').join('|')}))(?=\\s+(?:kilograms?|kilos?|kgs?|grams?|g)\\b)`, 'gi');

function spokenWeightNumber(phrase) {
  const [whole, fraction] = phrase.toLowerCase().split(' point ');
  let total = 0;
  let group = 0;
  for (const token of whole.split(/[ -]+/)) {
    if (token === 'thousand') { total += group * 1000; group = 0; }
    else if (token === 'hundred') group *= 100;
    else if (token !== 'and') group += tens[token] ?? smallNumbers.indexOf(token);
  }
  const decimal = fraction?.split(/[ -]+/).map(token => smallNumbers.indexOf(token)).join('');
  return decimal && /^\d+$/.test(decimal) ? `${total + group}.${decimal}` : String(total + group);
}

function grams(number, unit = '') {
  const parsed = Number(number.replace(',', '.')) * (/^k/i.test(unit) ? 1000 : 1);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function cutReference(text) {
  const match = text.match(originalAtEnd);
  return match
    ? { cutName: match[1].trim(), startingWeightG: grams(match[2], match[3]) }
    : { cutName: text.trim() };
}

export function parseVoiceCommand(text, awaitingCut = false, awaitingWeight = false) {
  let command = String(text || '').replace(/[’‘]/g, "'").trim()
    .replace(/[.!?]+$/, '').replace(/\s+/g, ' ').replace(spokenWeight, spokenWeightNumber);
  if (!command) return null;

  if (awaitingWeight) {
    if (command.split(/[ -]+/).every(word => weightWords.includes(word.toLowerCase()))) {
      command = spokenWeightNumber(command);
    }
    const reply = command.match(newWeightReply);
    if (reply) return { type: 'supply_weight', weightG: grams(reply[1], reply[2]) };
  }

  const create = command.match(createPrefix);
  if (create) {
    let details = command.slice(create[0].length).trim();
    const destination = details.match(createZone);
    if (destination) details = details.slice(0, destination.index).trim();
    const match = details.match(createWeight);
    const marked = match && (match[4] || /\b(?:with|at|weighing|weight)\b/i.test(details.slice(match[1].length)));
    const cutName = (marked ? match[1] : details).trim();
    return {
      type: 'create_cut',
      cutName,
      weightG: marked ? grams(match[3], match[4]) : null,
      zone: destination?.[1].toLowerCase().replace(/^eq /, '') ?? null,
    };
  }

  if (awaitingCut) {
    const chamber = command.match(chamberReply);
    if (chamber) return { type: 'identify_cut', cutZone: chamber[1].toLowerCase().replace(/^eq /, '') };
    const clarification = command.match(clarificationPattern);
    if (clarification) {
      return { type: 'identify_cut', startingWeightG: grams(clarification[1], clarification[2]) };
    }
    const current = command.match(currentWeightReference);
    if (current) {
      return { type: 'identify_cut', cutName: current[1], currentWeightG: grams(current[2], current[3]) };
    }
    const bareWeight = command.match(newWeightReply) || command.match(shorterWeightReference);
    if (bareWeight) return { type: 'identify_cut', referenceWeightG: grams(bareWeight[1], bareWeight[2]) };
  }

  const statusRequest = command.match(cutStatus) || command.match(askWeight);
  if (statusRequest) return { type: 'cut_status', ...cutReference(statusRequest[1]) };

  const log = command.match(logPattern);
  if (log && !/^(?:kilograms?|kgs?|grams?|g|for|four|4|on)$/i.test(log[3])) {
    return { type: 'log_weight', weightG: grams(log[1], log[2]), ...cutReference(log[3]) };
  }
  const namedLog = command.match(namedLogPattern);
  if (namedLog) {
    return { type: 'log_weight', ...cutReference(namedLog[1]), weightG: grams(namedLog[2], namedLog[3]) };
  }

  const weighIn = command.match(originalThenNew);
  if (weighIn) {
    return {
      type: 'log_weight',
      cutName: weighIn[1].trim(),
      startingWeightG: grams(weighIn[2], weighIn[3]),
      weightG: grams(weighIn[4], weighIn[5]),
    };
  }
  const startingFirst = command.match(startingWeightFirst);
  if (startingFirst) {
    return {
      type: 'log_weight',
      referenceWeightG: grams(startingFirst[1], startingFirst[2]),
      cutName: startingFirst[3].trim(),
      weightG: grams(startingFirst[4], startingFirst[5]),
    };
  }
  const namedUpdate = command.match(namedWeightUpdate);
  if (namedUpdate && !/^(?:create|add|new|delete|remove|move|transfer)\b/i.test(namedUpdate[1])) {
    return { type: 'log_weight', cutName: namedUpdate[1].trim(), weightG: grams(namedUpdate[2], namedUpdate[3]) };
  }
  const incompleteWeighIn = command.match(missingNewWeight);
  if (incompleteWeighIn) {
    return {
      type: 'request_weight',
      cutName: incompleteWeighIn[1].trim(),
      startingWeightG: grams(incompleteWeighIn[2], incompleteWeighIn[3]),
    };
  }
  const missingNamed = command.match(namedWeightMissing);
  if (missingNamed && !/^(?:create|add|new|delete|remove|move|transfer)\b/i.test(missingNamed[1])) {
    return { type: 'request_weight', cutName: missingNamed[1].trim() };
  }

  const unnamedMove = command.match(unnamedMovePattern);
  if (unnamedMove) {
    return { type: 'move_cut', zone: unnamedMove[1].toLowerCase().replace(/^eq /, '') };
  }
  const move = command.match(movePattern) || command.match(dictatedMovePattern);
  if (move) {
    const zone = move[2].toLowerCase().replace(/^eq /, '');
    return { type: 'move_cut', zone, ...cutReference(move[1]) };
  }

  const weightReference = command.match(weightReferenceFirst);
  if (weightReference && !/^(?:kilograms?|kgs?|grams?|g)$/i.test(weightReference[3])) {
    return {
      type: awaitingCut ? 'identify_cut' : 'request_weight',
      cutName: weightReference[3],
      referenceWeightG: grams(weightReference[1], weightReference[2]),
    };
  }

  const cutFirst = command.match(cutThenWeight);
  if (cutFirst && !/^(?:create|add|new|delete|remove|move|transfer|log|lock|logger|record)\b/i.test(cutFirst[1])) {
    return { type: 'log_weight', ...cutReference(cutFirst[1]), weightG: grams(cutFirst[2], cutFirst[3]) };
  }

  const weightOnly = command.match(logWeightOnly);
  if (weightOnly) return { type: 'log_weight', weightG: grams(weightOnly[1], weightOnly[2]) };
  const nameOnly = command.match(logNameOnly);
  if (nameOnly) return { type: 'request_weight', ...cutReference(nameOnly[1]) };

  const due = command.match(/^(?:what(?:'s| is) (?:due|ready)(?: next)?|what (?:is )?due next|what should i check next)(?: (?:in|from) (?:the )?(eq fridge|fridge|fermentation)(?: chamber)?)?$/i);
  if (due) {
    return { type: 'next_due', zone: due[1]?.toLowerCase().replace(/^eq /, '') };
  }
  return null;
}
