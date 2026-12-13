import { formatOffsetIsoDate } from './curingMath.js';

export const SAMPLE_MARK = 'Chamber workflow samples v2';
export const SAMPLE_MARKS = [SAMPLE_MARK, 'Visual sample set 84 v1'];

const scenarios = [
  { name: 'Coppa · Initial vacuum EQ', artwork: 'coppa', zone: 'fridge', weight: 970, start: -5, due: 9 },
  { name: 'Pancetta · EQ due today', artwork: 'belly', zone: 'fridge', method: 'dry_cure', weight: 780, start: -12, due: 0 },
  { name: 'Pork leg · Overdue wet brine', artwork: 'pork_leg', zone: 'fridge', method: 'wet_brine', weight: 1460, start: -14, due: -4 },
  { name: 'Gravlax · EQ only', artwork: 'salmon', zone: 'fridge', weight: 340, start: -1, due: 2, eqOnly: true },
  { name: 'Breast · Mid-cure rest', artwork: 'breast', weight: 720, hang: -22, logs: [[-14, 11], [-3, 24]], rest: [[-3, 4]] },
  { name: 'Guanciale · Overdue mid-cure rest', artwork: 'guanciale', weight: 710, hang: -23, logs: [[-9, 21]], rest: [[-9, -2]] },
  { name: 'Loin · Post-cure EQ', artwork: 'loin', weight: 610, hang: -34, logs: [[-22, 12], [-6, 34]], post: [-6, 2] },
  { name: 'Chorizo · Fermentation just started', artwork: 'chorizo', zone: 'fermentation', weight: 430, elapsed: 3, hours: 48 },
  { name: 'Fuet · Fermentation nearly due', keepBeforeDue: true, artwork: 'fuet', zone: 'fermentation', weight: 310, elapsed: 35, hours: 36 },
  { name: 'Finocchiona · Fermentation overdue', artwork: 'finocchiona', zone: 'fermentation', weight: 560, elapsed: 58, hours: 48 },
  { name: 'Salami · EQ then fermentation', artwork: 'salami', zone: 'fermentation', weight: 690, elapsed: 18, hours: 48, priorEq: -8 },
  { name: 'Bresaola · First hang only', artwork: 'bresaola', weight: 1250, hang: -2 },
  { name: 'Pork leg · Early drying', artwork: 'pork_leg_bone_in', weight: 3100, hang: -20, logs: [[-14, 3], [-4, 8]] },
  { name: 'Coppa · EQ then curing', artwork: 'coppa', weight: 1150, hang: -17, priorEq: -30, logs: [[-11, 6], [-3, 14]] },
  { name: 'Soppressata · First reading after EQ rest', artwork: 'soppressata', weight: 570, hang: -23, priorFerment: -25, logs: [[-16, 11], [-9, 19], [-2, 24]], rest: [[-9, -2, -4]] },
  { name: 'Speck · Two EQ rests', artwork: 'speck', weight: 1200, hang: -45, logs: [[-34, 12], [-24, 19], [-10, 25], [-3, 29]], rest: [[-34, -27, -28], [-10, -5, -5]] },
  { name: 'Brisket · Returned, awaiting weigh-in', artwork: 'brisket', weight: 890, hang: -23, logs: [[-10, 18]], rest: [[-10, -1, -3]] },
  { name: 'Landjäger · At lower target', roundDownAtTarget: true, artwork: 'landjager', weight: 500, hang: -18, logs: [[-7, 18], [-1, 30]] },
  { name: 'Pancetta · Within the warning buffer', artwork: 'belly', weight: 1000, hang: -35, logs: [[-15, 20], [-1, 35.6]] },
  { name: 'Lonza · Above the warning buffer', artwork: 'loin', weight: 525, hang: -34, logs: [[-18, 19], [-2, 39]] },
  { name: 'Salami · All stages completed', artwork: 'salami', weight: 600, hang: -41, priorEq: -49, priorFerment: -43, logs: [[-31, 12], [-27, 16], [-12, 31], [-9, 35]], rest: [[-27, -20, -20]], post: [-9, -2], done: -2 },
  { name: 'Tuna · Directly completed from brine', artwork: 'tuna', zone: 'fridge', method: 'wet_brine', weight: 480, start: -14, due: -8, done: -8, eqOnly: true },
  { name: 'Roll · Pulled without a rest', artwork: 'roll', weight: 830, hang: -36, logs: [[-17, 18], [-6, 33]], done: -6 },
  { name: 'Fish · One-day chart', artwork: 'fish', weight: 250, hang: -1, logs: [[-1, 4], [0, 7]], target: [20, 25] },
];

const mixedPieces = Array.from({ length: 10 }, (_, index) => {
  const name = `Milano split batch · Piece ${index + 1}`;
  const base = { name, batch: 'Milano split batch', artwork: 'salami', weight: 410 + index * 29 };
  if (index < 2) return { ...base, zone: 'fridge', start: -3, due: 4 };
  if (index < 4) return { ...base, zone: 'fermentation', elapsed: 8 + index * 7, hours: 36, priorEq: -10 };
  if (index < 8) return { ...base, hang: -22 - index, priorFerment: -25 - index, logs: [[-9, 12 + index], [-1, 22 + index]] };
  if (index === 8) return { ...base, hang: -34, logs: [[-10, 33]], post: [-10, 1] };
  return { ...base, hang: -34, logs: [[-5, 35]], done: -5 };
});
const postPieces = [0, 1, 2].map(index => ({
  name: `Post-cure pork legs · Piece ${index + 1}`,
  batch: 'Post-cure pork legs',
  artwork: 'pork_leg', weight: 1670 + 130 * index, hang: -35 - index,
  logs: [[-14, 18], [-5, 33 + index]], post: [-5, 2 + index],
}));

function variedScenarios(seed) {
  let state = seed >>> 0;
  const draw = (min, max) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return min + Math.floor(state / 4294967296 * (max - min + 1));
  };
  const splitExtras = Array.from({ length: draw(0, 4) }, (_, index) => ({
    ...mixedPieces[4 + index % 4], name: `Milano split batch · Extra piece ${index + 1}`,
  }));
  const postCount = draw(2, 5);
  const postBatch = Array.from({ length: postCount }, (_, index) => ({
    ...postPieces[index % postPieces.length], name: `Post-cure pork legs · Piece ${index + 1}`,
  }));
  const shapes = ['coppa', 'belly', 'brisket', 'bresaola', 'loin', 'chorizo', 'fuet', 'fish'];
  const extras = Array.from({ length: draw(2, 5) }, (_, index) => {
    const artwork = shapes[draw(0, shapes.length - 1)];
    const base = { name: `Extra ${artwork} · ${index + 1}`, artwork, weight: draw(200, 1900) };
    const route = draw(0, 3);
    if (route === 0) return { ...base, zone: 'fridge', start: -9, due: draw(-1, 8), method: ['eq_vacuum', 'dry_cure', 'wet_brine'][draw(0, 2)] };
    if (route === 1) return { ...base, zone: 'fermentation', elapsed: draw(5, 65), hours: 48 };
    if (route === 2) return { ...base, hang: -26, priorEq: -36, logs: [[-14, 10], [-3, draw(16, 29)]] };
    return { ...base, hang: -23, priorFerment: -25, logs: [[-12, 12], [-2, 34]], done: -1 };
  });
  return [...scenarios, ...mixedPieces, ...splitExtras, ...postBatch, ...extras].map(item => {
    const shift = draw(-4, 0);
    const weight = Math.max(100, Math.round(item.weight * draw(78, 134) / 100));
    const [lower, upper] = item.target ?? [draw(28, 33), 0];
    const max = upper || lower + draw(3, 7);
    const lossWithinScenario = loss => item.target ? loss : loss <= 30 ? loss * lower / 30
      : loss <= 35 ? lower + (loss - 30) * (max - lower) / 5 : max + loss - 35;
    return {
      ...item, weight, target: [lower, max],
      start: item.start == null ? undefined : item.start + shift,
      hang: item.hang == null ? undefined : item.hang + shift,
      priorEq: item.priorEq == null ? undefined : item.priorEq + shift,
      priorFerment: item.priorFerment == null ? undefined : item.priorFerment + shift,
      elapsed: item.elapsed == null ? undefined : Math.min(item.keepBeforeDue ? item.hours - 1 : Infinity, Math.max(1, item.elapsed + draw(-2, 2))),
      logs: item.logs?.map(([date, loss]) => [date + shift, lossWithinScenario(loss)]),
      rest: item.rest?.map(([start, scheduled, returned]) => [
        start + shift, returned == null ? scheduled : scheduled + shift,
        returned == null ? undefined : returned + shift,
      ]),
      post: item.post?.map((date, index) => index === 0 || item.done != null ? date + shift : date),
      done: item.done == null ? undefined : item.done + shift,
    };
  });
}

export function buildSampleCuts(anchor = new Date(), seed = 0, utcOffset) {
  const minute = 60000;
  const localClock = (date, offsetDays = 0) => new Date(+date + offsetDays * 86400000 - utcOffset * minute).toISOString();
  const day = offset => utcOffset == null ? formatOffsetIsoDate(offset, anchor) : localClock(anchor, offset).slice(0, 10);
  const at = offset => `${day(offset)}T12:00:00`;
  const instant = offset => utcOffset == null ? new Date(at(offset)).toISOString()
    : new Date(Date.parse(at(offset) + 'Z') + utcOffset * minute).toISOString();
  const selected = seed ? variedScenarios(seed) : [...scenarios, ...mixedPieces, ...postPieces];
  return selected.map((scenario, index) => {
    const { name, artwork, weight, zone = 'curing', batch, hang, elapsed, hours = 48, rest = [], post, done, eqOnly = false } = scenario;
    const method = scenario.method || 'eq_vacuum';
    const [targetMinPct, targetMaxPct] = scenario.target ?? [30, 35];
    const fermentationStart = elapsed == null ? null : new Date(anchor.getTime() - elapsed * 3600000);
    const startDate = hang != null ? day(hang) : fermentationStart ? (utcOffset == null ? formatOffsetIsoDate(0, fermentationStart) : localClock(fermentationStart).slice(0, 10)) : day(scenario.start);
    const initialStages = [];
    if (scenario.priorEq != null) initialStages.push({
      zone: 'fridge', started_at: day(scenario.priorEq),
      ended_at: scenario.priorFerment != null ? day(scenario.priorFerment) : startDate, weight_g: weight,
    });
    if (scenario.priorFerment != null) initialStages.push({
      zone: 'fermentation', started_at: at(scenario.priorFerment), ended_at: startDate, weight_g: weight,
    });
    const logs = (scenario.logs ?? []).map(([date, loss], order) => ({
      date: day(date), weight: (scenario.roundDownAtTarget && loss === targetMinPct ? Math.floor : Math.round)(weight * (1 - loss / 100) * 10) / 10, order,
    }));
    const currentWeight = logs.at(-1)?.weight ?? weight;
    const activeRest = rest.find(([, , returned]) => returned == null);
    const fridgeStart = post?.[0] ?? activeRest?.[0];
    const fridgeDue = post?.[1] ?? activeRest?.[1];
    const finalZone = fridgeStart == null ? zone : 'fridge';
    const entryWeight = offset => logs.findLast(log => log.date <= day(offset))?.weight ?? weight;
    const patch = {
      zone: finalZone,
      stage: finalZone === 'fridge' ? 'fridge' : 'chamber',
      sheet_status: post ? 'Post-Cure EQ' : activeRest ? 'Mid-Cure EQ'
        : zone === 'fridge' ? 'Fridge Curing' : zone === 'fermentation' ? 'Fermenting' : 'Curing',
      original_start_date: initialStages.length ? initialStages[0].started_at.slice(0, 10) : startDate,
      start_date: fridgeStart == null ? startDate : day(fridgeStart),
      ready_date: finalZone === 'fridge' ? day(fridgeDue ?? scenario.due) : null,
      current_weight_g: currentWeight,
      ...(finalZone === 'fridge' ? { green_weight_g: currentWeight, cure_method: method } : {}),
      initial_stages: initialStages,
      eq_rests: rest.map(([start, scheduled, returned]) => ({
        started: day(start), scheduled: day(scheduled), ...(returned != null ? { returned: day(returned) } : {}),
        weight: entryWeight(start), from_zone: 'curing', remaining_days: 9,
      })),
      ...(scenario.priorFerment != null ? { last_fermentation_started_at: instant(scenario.priorFerment) } : {}),
      ...(fermentationStart ? { fermentation_started_at: fermentationStart.toISOString(), last_fermentation_started_at: fermentationStart.toISOString() } : {}),
    };
    return {
      name, batch, patch, logs, completedAt: done == null ? null : instant(done),
      input: {
        name: `Sample · ${name}`, zone, cutType: `artwork:${artwork}`, startDate, sortOrder: index,
        ...(zone === 'fridge' ? { readyDate: day(scenario.due) } : {}),
        greenWeightG: weight, startWeightG: weight, cureMethod: method, eqOnly,
        brineWaterG: method === 'wet_brine' ? Math.round(weight * .5) : 0,
        fermentationTargetHours: hours,
        fermentationStartTime: fermentationStart && (utcOffset == null
          ? fermentationStart.toTimeString().slice(0, 5) : localClock(fermentationStart).slice(11, 16)),
        targetMinPct, targetMaxPct, notes: SAMPLE_MARK,
      },
    };
  });
}
export const MAX_SAMPLE_CUTS = 200;

export function generateSampleCuts(count, anchor, seed, utcOffset = anchor.getTimezoneOffset()) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SAMPLE_CUTS) {
    throw new RangeError(`Enter a whole number from 1 to ${MAX_SAMPLE_CUTS}.`);
  }

  const result = [];
  for (let block = 0; result.length < count; block += 1) {
    const pool = buildSampleCuts(anchor, ((seed + Math.imul(block, 2654435761)) >>> 0) || 1, utcOffset);
    const priorities = [
      'Overdue wet brine', 'EQ only', 'Above the warning buffer', 'All stages completed',
      'Fermentation overdue', 'EQ due today', 'awaiting weigh-in',
    ].map(label => pool.find(fixture => fixture.name.includes(label)));
    const shift = (seed + block) % 5;
    const first = priorities.slice(shift, 5).concat(priorities.slice(0, shift), priorities.slice(5));
    const splitBatch = pool.filter(fixture => fixture.batch === 'Milano split batch');
    const representatives = ['fridge', 'fermentation', 'curing'].map(zone =>
      splitBatch.find(fixture => fixture.patch.zone === zone && !fixture.completedAt));
    const selected = new Set([...first, ...representatives]);
    const remaining = pool.filter(fixture => !selected.has(fixture));
    let state = (seed + block) >>> 0;
    for (let index = remaining.length - 1; index > 0; index -= 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const swap = Math.floor(state / 4294967296 * (index + 1));
      [remaining[index], remaining[swap]] = [remaining[swap], remaining[index]];
    }
    const take = [...first, ...representatives, ...remaining].slice(0, count - result.length);
    const batchSizes = new Map();
    for (const fixture of take) {
      if (fixture.batch) batchSizes.set(fixture.batch, (batchSizes.get(fixture.batch) || 0) + 1);
    }
    for (const fixture of take) {
      const suffix = block ? ` · Set ${block + 1}` : '';
      result.push({
        ...fixture, name: fixture.name + suffix,
        batch: batchSizes.get(fixture.batch) > 1 ? fixture.batch + suffix : undefined,
        input: { ...fixture.input, sortOrder: result.length },
      });
    }
  }
  return result;
}
