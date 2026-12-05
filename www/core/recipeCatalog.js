import { CUT_PRESET_GROUPS, getCutArtwork } from './cutArtwork.js';

const cooler = 'https://twoguysandacooler.com/';
const marian = 'https://www.meatsandsausages.com/sausage-recipes/';

function measured(name, preset, source, base_weight_g, ingredients, settings) {
  const presets = Array.isArray(preset) ? preset : [preset];
  const [cut, category] = CUT_PRESET_GROUPS.flatMap(([, cuts]) => cuts).find(([cut]) => cut === presets[0]);
  const starting_zone = category === 'salami' ? 'fermentation' : 'fridge';
  return {
    name, presets, source, base_weight_g, starting_zone,
    cut_type: `artwork:${getCutArtwork(category, cut).artwork}`,
    cure_method: 'eq_vacuum',
    method: 'Follow the original recipe for the full process and its readiness checks.',
    ingredients: ingredients.map(([name, amount, unit = 'g']) => ({ name, amount, unit })),
    ...settings,
  };
}

export const RECIPE_CATALOG = [
  measured('Calabrian Pork Tenderloin', 'Pork Tenderloin', cooler + 'calabrian-pork-tenderloin/', 500, [
    ['Kosher salt', 12.5], ['Insta Cure #2', 1.25], ['Sugar', 3.75], ['Black pepper', 2.5],
    ['Dried rosemary', 1], ['Minced garlic', 3.75], ['Juniper berries', 2, 'whole'],
  ], {
    eq_days: 6, target_min_pct: 35, target_max_pct: 35,
    method: 'See the original recipe for the Calabrian pepper coating, wrap and full process.',
  }),
  measured('Savory Pork Tenderloin', 'Pork Tenderloin', cooler + 'dry-cured-savory-pork-tenderloin/', 1000, [
    ['Kosher salt', 25], ['Insta Cure #1', 2.5], ['White pepper', 3], ['Fennel pollen', 5],
    ['SavorYe', 7], ['Onion powder', 2], ['Granulated garlic', 3],
  ], {}),
  measured('Milano Salami', 'Milano Salami', marian + 'salami-milano', 1000, [
    ['Salt', 28], ['Cure #2', 2.5], ['Lean pork', 500], ['Beef chuck', 300], ['Pork back fat', 200],
    ['Dextrose', 2], ['Sugar', 3], ['White pepper', 3], ['Garlic powder', 1], ['T-SPX starter culture', 0.12],
  ], { backFatPct: 20, fermentation_hours: 72, target_min_pct: 30, target_max_pct: 35 }),
  measured('Finocchiona', 'Finocchiona', marian + 'salami-finocchiona', 1000, [
    ['Salt', 28], ['Cure #2', 2.5], ['Lean pork', 400], ['Beef chuck', 400], ['Pork back fat', 200],
    ['Dextrose', 2], ['Sugar', 2], ['White pepper', 2], ['Black peppercorns', 4], ['Fennel seeds', 3],
    ['Garlic', 2], ['Chianti', 25, 'ml'], ['T-SPX starter culture', 0.12],
  ], { backFatPct: 20, fermentation_hours: 72, target_min_pct: 30, target_max_pct: 35 }),
  measured('Tuscan Finocchiona', 'Finocchiona', cooler + 'how-to-make-tuscan-finocchiona-salami/', 2000, [
    ['Kosher salt', 50], ['Insta Cure #2', 5], ['Lean pork', 1400], ['Pork back fat', 600],
    ['Dextrose', 4], ['Black pepper', 7.4], ['Minced garlic', 11], ['Toasted fennel seeds', 7.4],
    ['Fennel pollen', 6.6], ['Turbinado sugar', 4], ['Nonfat dry milk', 20], ['Sambuca', 2, 'tbsp'],
    ['Flavor of Italy starter culture', 0.5, 'tsp'], ['Distilled water for starter', 0.25, 'cup'],
  ], {
    backFatPct: 30,
    method: 'Use the starter and casing specified in the source. It also lists a separate Mold 600 casing treatment and uses a measured pH endpoint.',
  }),
  measured('Spicy Capocollo with Cure #2', ['Coppa', 'Capocollo'], cooler + 'spicy-capocollo/', 1000, [
    ['Kosher salt', 27.5], ['Insta Cure #2', 2.5], ['Turbinado sugar', 15], ['Black pepper', 2.5],
    ['Red pepper flakes', 2.2], ['Cayenne', 3.2], ['Calabrian pepper powder', 3.2],
    ['Garlic powder', 3.8], ['Smoked paprika', 3.2],
  ], {
    target_min_pct: 33, target_max_pct: 35,
    method: 'This is the source’s Cure #2 variation, with kosher salt reduced by the weight of the cure. Check the original method for the cure time based on thickness.',
  }),
  measured('Italian-style Pork Belly', 'Pancetta', cooler + 'no-nitrite-italian-bacon/', 1000, [
    ['Kosher salt', 16.6], ['EcoCure #1', 10], ['SavorYe', 7], ['Black pepper', 3], ['Smoked paprika', 4],
    ['Granulated garlic', 6], ['Onion powder', 3], ['Bay leaf powder', 1.5],
  ], { method: 'Uses the named EcoCure product. Follow the source for the curing and cooking options.' }),
  measured('Bresaola', 'Bresaola', cooler + 'making-bresaola-better/', 2270, [
    ['Kosher salt', 51], ['Insta Cure #2', 5.6], ['Sugar', 34], ['Black pepper', 9],
    ['Fresh rosemary', 4.5], ['Fresh thyme', 6.8], ['Juniper berries', 10, 'whole'],
  ], { eq_days: 21, target_min_pct: 35, target_max_pct: 37 }),
  measured('Soppressata di Calabria', 'Soppressata', cooler + 'soppressata-di-calabria-step-by-step-video-tutorial/', 2270, [
    ['Kosher salt', 56.75], ['Insta Cure #2', 5.67], ['Lean pork', 1589], ['Pork back fat', 681],
    ['Black pepper', 2.27], ['Whole peppercorns', 4.54], ['Dextrose', 4.54], ['Sugar', 2.27],
    ['Calabrian pepper flakes', 2.27], ['Calabrian pepper powder', 15.89], ['Garlic powder', 6.81],
    ['T-SPX starter culture', 0.25, 'tsp'],
  ], {
    backFatPct: 30, target_min_pct: 38, target_max_pct: 40,
    method: 'Check the source for optional ingredients, starter preparation and the measured fermentation endpoint.',
  }),
  measured('Cacciatore', 'Cacciatore', marian + 'fermented/italian/salamini-italiani-cacciatora', 1000, [
    ['Salt', 28], ['Cure #2', 2.5], ['Lean pork', 700], ['Back fat or fatty pork', 300],
    ['Pepper', 1], ['Minced garlic', 7], ['Dextrose', 3], ['Sugar', 3], ['Red wine', 15, 'ml'],
    ['T-SPX starter culture', 0.12],
  ], { fermentation_hours: 72 }),
  measured('Landjäger', 'Landjäger', marian + 'landjager', 1000, [
    ['Salt', 28], ['Cure #2', 2.5], ['Pork', 700], ['Lean beef', 300], ['Dextrose', 3], ['Pepper', 3],
    ['Cumin', 2], ['Nutmeg', 1], ['T-SPX starter culture', 0.12],
  ], { fermentation_hours: 72, target_min_pct: 30, target_max_pct: 30 }),
  measured('Genoa Salami', 'Genoa Salami', marian + 'salami-genoa', 1000, [
    ['Salt', 28], ['Cure #2', 2.5], ['Lean pork', 400], ['Beef chuck', 400], ['Pork back fat', 200],
    ['Dextrose', 2], ['Sugar', 3], ['White pepper', 3], ['Garlic powder', 1], ['T-SPX starter culture', 0.12],
  ], { backFatPct: 20 }),
  measured('Fuet in 32–34 mm casings', 'Fuet', cooler + 'fuet-salami/', 1000, [
    ['Kosher salt', 25], ['Insta Cure #1', 2.5], ['Lean pork', 800], ['Pork back fat', 200],
    ['Dextrose', 2], ['Minced garlic', 10], ['White pepper', 5], ['White wine', 50, 'ml'],
    ['Flavor of Italy starter culture', 0.25, 'tsp'], ['Distilled water for starter', 0.125, 'cup'],
  ], {
    backFatPct: 20, fermentation_hours: 24, target_min_pct: 30, target_max_pct: 40,
    method: 'These ingredients are for the narrow casing specified in the title. See the source for pH checks and the separate optional Mold 600 treatment.',
  }),
  measured('Spanish Chorizo in 29–30 mm casings', 'Chorizo', cooler + 'spanish-chorizo/', 1000, [
    ['Kosher salt', 25], ['Insta Cure #1', 2.5], ['Lean pork', 700], ['Pork back fat', 300],
    ['Spicy paprika', 7.5], ['Sweet smoked paprika', 17.5], ['Garlic powder', 4], ['Oregano', 2.5],
    ['Dextrose', 2], ['Nonfat dry milk (optional)', 20],
    ['Flavor of Italy starter culture', 0.25, 'tsp'], ['Distilled water for starter', 0.25, 'cup'],
  ], {
    backFatPct: 30, fermentation_hours: 24, target_min_pct: 40, target_max_pct: 40,
    method: 'Use the casing size and culture specified in the source and verify fermentation with a pH measurement.',
  }),
  measured('Fennel and Rosemary Guanciale', 'Guanciale', cooler + 'how-to-make-guanciale/', 500, [
    ['Kosher salt', 12.5], ['Insta Cure #2', 1.25], ['Cracked black pepper', 3.75], ['Red pepper flakes', 1.25],
    ['Light brown sugar', 8.75], ['Fennel seeds', 2.5], ['Fresh rosemary', 1, 'small sprig'],
  ], {}),
  measured('Lomo Curado with Cure #2', 'Lonza', cooler + 'spanish-lomo-curado/', 1000, [
    ['Kosher salt', 27.5], ['Insta Cure #2', 2.5], ['Turbinado sugar', 15], ['Black pepper', 1.5],
    ['Sweet Spanish paprika', 5], ['Hot Spanish paprika', 5], ['Garlic powder', 3], ['Onion powder', 2],
  ], { target_min_pct: 35, target_max_pct: 35,
    method: 'This version uses the source’s optional Cure #2 and reduces the plain salt accordingly. Check the original method for the cure time based on thickness.' }),
  measured('Saucisson Sec', 'Saucisson Sec', cooler + 'saucisson-sec/', 1000, [
    ['Kosher salt', 25], ['Insta Cure #2', 2.5], ['Lean pork', 700], ['Pork back fat', 300],
    ['Dextrose', 2], ['Black pepper', 5], ['Minced garlic', 10], ['White wine', 30, 'ml'],
    ['Flavor of Italy starter culture', 0.25, 'tsp'], ['Distilled water for starter', 0.125, 'cup'],
  ], {
    backFatPct: 30, fermentation_hours: 24, target_min_pct: 35, target_max_pct: 40,
    method: 'Follow the original recipe for the casing, measured pH endpoint and optional casing mold.',
  }),
];
