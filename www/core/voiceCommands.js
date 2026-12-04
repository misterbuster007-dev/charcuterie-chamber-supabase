const weightPattern = String.raw`(\d+(?:[.,]\d+)?)\s*(kilograms?|kgs?|grams?|g)?`;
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
  String.raw`^(?:(?:the one (?:that )?)|(.+?)\s+)?(?:currently\s+weighs|current(?:\s+weight)?(?:\s+is)?|weighs|now\s+weighs)\s+${weightPattern}$`, 'iu',
);
const originalAtEnd = new RegExp(String.raw`^(.+?)\s+${startingPattern}$`, 'i');
const clarificationPattern = new RegExp(
  String.raw`^(?:the one (?:that )?)?${startingPattern}$`, 'i',
);
const movePattern = /^(?:(?:move|transfer)\s+)?(.+?)\s+to\s+(?:the\s+)?(eq fridge|fridge|curing|fermentation)(?:\s+chamber)?$/i;
const dictatedMovePattern = /^(?:move|transfer)\s+(.+?)\s+(?:2|two|too)\s+(?:the\s+)?(eq fridge|fridge|curing|fermentation)(?:\s+chamber)?$/i;
const unnamedMovePattern = /^(?:(?:move|transfer)\s+(?:to|2|two|too)|to)\s+(?:the\s+)?(eq fridge|fridge|curing|fermentation)(?:\s+chamber)?$/i;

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
  const command = String(text || '').replace(/[’‘]/g, "'").trim()
    .replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
  if (!command) return null;

  if (awaitingWeight) {
    const reply = command.match(newWeightReply);
    if (reply) return { type: 'supply_weight', weightG: grams(reply[1], reply[2]) };
  }

  if (awaitingCut) {
    const clarification = command.match(clarificationPattern);
    if (clarification) {
      return { type: 'identify_cut', startingWeightG: grams(clarification[1], clarification[2]) };
    }
    const current = command.match(currentWeightReference);
    if (current) {
      return { type: 'identify_cut', cutName: current[1], currentWeightG: grams(current[2], current[3]) };
    }
    const bareWeight = command.match(newWeightReply);
    if (bareWeight) return { type: 'identify_cut', referenceWeightG: grams(bareWeight[1], bareWeight[2]) };
  }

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
      startingWeightG: grams(startingFirst[1], startingFirst[2]),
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

  if (/^(?:what(?:'s| is) (?:due|ready)(?: next)?|what (?:is )?due next)(?: (?:in|from) (?:the )?(?:eq )?fridge)?$/i.test(command)) {
    return { type: 'next_due' };
  }
  return null;
}
