// Presets fill the name and existing database category. The artwork can be
// more specific than the category without adding a database field.
export const CUT_PRESET_GROUPS = [
  ['Fish & Seafood', [
    ['Gravlax Salmon', 'fish', 'salmon'],
    ['Cold-Smoked Salmon', 'fish', 'salmon'],
    ['Cured Trout Fillet', 'fish'],
    ['Cured Tuna Loin', 'fish', 'tuna'],
    ['Swordfish Belly Cure', 'fish', 'tuna'],
    ['Cured Mackerel', 'fish'],
  ]],
  ['Whole-Muscle & EQ Fridge Cuts', [
    ['Pork Tenderloin', 'tenderloin'],
    ['Lonza', 'tenderloin', 'loin'],
    ['Coppa', 'coppa'],
    ['Capocollo', 'coppa'],
    ['Boneless Pork Leg', 'pork_leg'],
    ['Speck', 'pork_leg', 'speck'],
    ['Pancetta', 'coppa', 'belly'],
    ['Guanciale', 'coppa', 'guanciale'],
    ['Bresaola', 'pork_leg', 'bresaola'],
    ['Duck Prosciutto (Magret)', 'coppa', 'breast'],
    ['Pork Belly Bacon', 'coppa', 'belly'],
    ['Cured Beef Brisket', 'coppa', 'brisket'],
    ['Lamb Loin Cure', 'tenderloin', 'loin'],
    ['Turkey Breast Ham', 'coppa', 'breast'],
    ['Cured Chicken Roll', 'tenderloin', 'roll'],
  ]],
  ['Dry-Cured Salami', [
    ['Soppressata', 'salami', 'soppressata'],
    ['Finocchiona', 'salami', 'finocchiona'],
    ['Salame Felino', 'salami'],
    ['Milano Salami', 'salami'],
    ['Genoa Salami', 'salami'],
    ['Chorizo', 'salami', 'chorizo'],
    ['Saucisson Sec', 'salami'],
    ['Fuet', 'salami', 'fuet'],
    ['Cacciatore', 'salami'],
    ['Landjäger', 'salami', 'landjager'],
  ]],
];

const ARTWORK = {
  coppa: [46, 68],
  tenderloin: [24, 76],
  pork_leg: [54, 80],
  fish: [46, 68],
  salmon: [51, 72],
  salami: [26, 74],
  tuna: [34, 67],
  loin: [37, 73],
  speck: [52, 65],
  belly: [53, 65],
  guanciale: [51, 65],
  bresaola: [36, 73],
  breast: [47, 68],
  brisket: [54, 66],
  roll: [42, 68],
  soppressata: [38, 70],
  finocchiona: [37, 74],
  chorizo: [43, 74],
  fuet: [20, 79],
  landjager: [29, 73],
};

const NAME_VARIANTS = {
  coppa: [
    [/pancetta|\bbacon\b|pork belly/i, 'belly'],
    [/guanciale|pork jowl/i, 'guanciale'],
    [/magret|duck prosciutto|turkey breast/i, 'breast'],
    [/brisket/i, 'brisket'],
    [/bresaola/i, 'bresaola'],
    [/speck/i, 'speck'],
  ],
  pork_leg: [[/speck/i, 'speck'], [/bresaola/i, 'bresaola']],
  tenderloin: [[/chicken roll/i, 'roll'], [/lonza|lamb loin|lonzino/i, 'loin']],
  fish: [[/salmon|gravlax/i, 'salmon'], [/tuna|swordfish/i, 'tuna']],
  salami: [
    [/soppressata/i, 'soppressata'],
    [/finocchiona/i, 'finocchiona'],
    [/chorizo/i, 'chorizo'],
    [/fuet/i, 'fuet'],
    [/landj[äa]ger/i, 'landjager'],
  ],
};

const PRESETS_BY_NAME = new Map(
  CUT_PRESET_GROUPS.flatMap(([, cuts]) => cuts.map((cut) => [cut[0].toLowerCase(), cut])),
);

export function getCutArtwork(category, name) {
  const preset = PRESETS_BY_NAME.get(String(name || '').trim().toLowerCase());
  const variant = NAME_VARIANTS[category]?.find(([pattern]) => pattern.test(name || ''));
  const artwork = (preset?.[1] === category && preset[2]) || variant?.[1] || category;
  const [width, height] = ARTWORK[artwork] || ARTWORK.coppa;
  return { artwork: ARTWORK[artwork] ? artwork : 'coppa', width, height };
}
