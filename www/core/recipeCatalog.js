import { getCutArtwork } from './cutArtwork.js';

const cooler = 'https://twoguysandacooler.com/';
const marian = 'https://www.meatsandsausages.com/sausage-recipes/';

function measured(name, preset, source, base_weight_g, ingredients, settings) {
  const starting_zone = settings.fermentation_hours ? 'fermentation' : 'fridge';
  return {
    name, presets: [preset], source, base_weight_g, starting_zone,
    cut_type: `artwork:${getCutArtwork(starting_zone === 'fridge' ? 'tenderloin' : 'salami', preset).artwork}`,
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
  { name: 'Tuscan Finocchiona', presets: ['Finocchiona'], source: cooler + 'how-to-make-tuscan-finocchiona-salami/' },
  { name: 'Spicy Capocollo', presets: ['Coppa', 'Capocollo'], source: cooler + 'spicy-capocollo/' },
  { name: 'Italian-style Pork Belly', presets: ['Pancetta'], source: cooler + 'no-nitrite-italian-bacon/' },
  { name: 'Pancetta', presets: ['Pancetta'], source: 'https://www.meatsandsausages.com/hams-other-meats/pancetta' },
  { name: 'Salame Felino', presets: ['Salame Felino'], source: marian + 'fermented/italian/salami-felino' },
  { name: 'Bresaola', presets: ['Bresaola'], source: cooler + 'making-bresaola-better/' },
  { name: 'Soppressata di Calabria', presets: ['Soppressata'], source: cooler + 'soppressata-di-calabria-step-by-step-video-tutorial/' },
  { name: 'Cacciatorini', presets: ['Cacciatore'], source: cooler + 'cacciatorini-the-easy-salami/' },
];
