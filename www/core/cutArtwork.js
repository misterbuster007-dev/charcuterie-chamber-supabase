// Presets retain their original category mappings for older saved cuts.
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
  pork_leg_bone_in: [54, 80],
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

const ARTWORK_LABELS = {
  coppa: 'Coppa',
  tenderloin: 'Pork tenderloin',
  pork_leg: 'Boneless pork leg',
  pork_leg_bone_in: 'Bone-in pork leg',
  fish: 'Fish fillet',
  salmon: 'Salmon fillet',
  salami: 'Classic salami stick',
  tuna: 'Tuna loin',
  loin: 'Lonza / pork loin',
  speck: 'Speck',
  belly: 'Pancetta / pork belly',
  guanciale: 'Guanciale',
  bresaola: 'Bresaola',
  breast: 'Cured breast',
  brisket: 'Brisket',
  roll: 'Chicken roll',
  soppressata: 'Soppressata',
  finocchiona: 'Finocchiona',
  chorizo: 'Chorizo',
  fuet: 'Fuet',
  landjager: 'Landjäger',
};

export const CUT_ARTWORK_OPTIONS = Object.entries(ARTWORK_LABELS).map(([artwork, label]) => ({
  label, artwork, value: `artwork:${artwork}`,
}));

export function getExplicitCutArtwork(cutType) {
  const key = String(cutType || '').match(/^artwork:([a-z_]+)$/)?.[1];
  return key && Object.hasOwn(ARTWORK, key) ? key : '';
}

const NAME_VARIANTS = {
  coppa: [
    [/pancetta|\bbacon\b|pork belly/i, 'belly'],
    [/guanciale|pork jowl/i, 'guanciale'],
    [/magret|duck prosciutto|turkey breast/i, 'breast'],
    [/brisket/i, 'brisket'],
    [/bresaola/i, 'bresaola'],
    [/speck/i, 'speck'],
  ],
  pork_leg: [[/\bbone[ -]in\b/i, 'pork_leg_bone_in'], [/speck/i, 'speck'], [/bresaola/i, 'bresaola']],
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

export function getCutArtwork(category, name, cutType) {
  const preset = PRESETS_BY_NAME.get(String(name || '').trim().toLowerCase());
  const variant = NAME_VARIANTS[category]?.find(([pattern]) => pattern.test(name || ''));
  const match = getExplicitCutArtwork(cutType) || (preset?.[1] === category && preset[2]) || variant?.[1] || category;
  const artwork = Object.hasOwn(ARTWORK, match) ? match : 'coppa';
  const [width, height] = ARTWORK[artwork];
  return { artwork, width, height };
}
