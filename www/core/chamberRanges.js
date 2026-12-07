export function parseChamberRange(value) {
  const match = value?.match(/^\s*([-−]?\d+(?:[.,]\d+)?)\s*(?:°\s*C?|C|%)?\s*[-–—]\s*([-−]?\d+(?:[.,]\d+)?)/iu);
  return match?.slice(1).map(part => Number(part.replace('−', '-').replace(',', '.'))) ?? null;
}

export function formatChamberRange(value, unit) {
  const range = parseChamberRange(value);
  return range ? range.join('–') + unit : value || '';
}
