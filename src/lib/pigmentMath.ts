export type PigmentId = 'red' | 'yellow' | 'blue' | 'white' | 'black';

export interface PigmentRecipe {
  red: number;
  yellow: number;
  blue: number;
  white: number;
  black: number;
}

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface Lab {
  l: number;
  a: number;
  b: number;
}

export interface PigmentDefinition {
  id: PigmentId;
  name: string;
  shortName: string;
  code: string;
  hex: string;
  labelBandHex: string;
  labelTextHex: string;
  capacityMl: number;
  strength: number; // relative tinting power in Kubelka-Munk mixture
}

export const PIGMENT_ORDER: PigmentId[] = ['red', 'yellow', 'blue', 'white', 'black'];

export const EMPTY_RECIPE: PigmentRecipe = {
  red: 0,
  yellow: 0,
  blue: 0,
  white: 0,
  black: 0,
};

/**
 * 9-band spectral reflectance curves (420nm to 660nm in 30nm steps)
 * calibrated after studio primary pigments (Primary Red, Primary Yellow,
 * Ultramarine/Cobalt Blue, Titanium White, Ivory Black) so a 5-tube palette
 * produces clean pinks, purples, oranges, greens, navies, and earth tones.
 */
const BANDS = 9;

// Reflectance values R(lambda) in (0.004, 0.995)
// Wavelengths: [420, 450, 480, 510, 540, 570, 600, 630, 660]
// Tuned for vivid secondary mixes in real acrylic/oil workshops (like Mixbox primaries)
const PIGMENT_REFLECTANCE: Record<PigmentId, number[]> = {
  // Primary Red (rich crimson-scarlet with subtle rose tail for pink/purple clarity)
  red:    [0.145, 0.110, 0.048, 0.040, 0.055, 0.165, 0.620, 0.875, 0.925],
  // Primary Yellow (luminous lemon-cadmium yellow for vivid green & fiery orange)
  yellow: [0.042, 0.048, 0.145, 0.680, 0.935, 0.968, 0.972, 0.958, 0.935],
  // Cobalt / Ultramarine Blue (vibrant blue with clean green overlap for leaf green)
  blue:   [0.685, 0.785, 0.560, 0.255, 0.088, 0.042, 0.036, 0.042, 0.068],
  // Titanium White (crisp bright neutral scattering)
  white:  [0.978, 0.982, 0.984, 0.985, 0.985, 0.984, 0.982, 0.980, 0.976],
  // Ivory Black (deep velvet neutral absorption)
  black:  [0.015, 0.014, 0.014, 0.014, 0.014, 0.014, 0.014, 0.015, 0.015],
};

// Normalized scattering/tinting strength (higher white lift makes pastels airy & intuitive)
const PIGMENT_STRENGTH: Record<PigmentId, number> = {
  red: 0.95,
  yellow: 0.75,
  blue: 0.95,
  white: 1.55,
  black: 1.45,
};

// Precomputed K/S = (1 - R)^2 / (2 * R) for fast per-pixel canvas mixing
export const PIGMENT_KS: Float32Array[] = PIGMENT_ORDER.map((id) => {
  const arr = new Float32Array(BANDS);
  const refl = PIGMENT_REFLECTANCE[id];
  for (let i = 0; i < BANDS; i++) {
    const r = Math.max(0.004, Math.min(0.996, refl[i]));
    arr[i] = ((1 - r) * (1 - r)) / (2 * r);
  }
  return arr;
});

// Balanced 9-band spectral -> linear sRGB basis (rows normalized so flat 1.0 -> (1,1,1))
const RAW_W_R = [ 0.045,  0.000, -0.025, -0.055,  0.015,  0.240,  0.375,  0.280,  0.125];
const RAW_W_G = [ 0.000,  0.005,  0.095,  0.320,  0.385,  0.195,  0.015, -0.015,  0.000];
const RAW_W_B = [ 0.235,  0.485,  0.255,  0.025,  0.000,  0.000,  0.000,  0.000,  0.000];

function normalizeRow(row: number[]): Float32Array {
  const sum = row.reduce((a, b) => a + b, 0);
  return new Float32Array(row.map((v) => v / sum));
}

const W_R = normalizeRow(RAW_W_R);
const W_G = normalizeRow(RAW_W_G);
const W_B = normalizeRow(RAW_W_B);

// Flat lookup strengths array in PIGMENT_ORDER
const STRENGTH_ARR = new Float32Array(PIGMENT_ORDER.map((id) => PIGMENT_STRENGTH[id]));

// Fast gamma LUT (4096 entries for [0, 1] linear -> 0..255 sRGB)
const GAMMA_LUT_SIZE = 4096;
const GAMMA_LUT = new Uint8Array(GAMMA_LUT_SIZE + 1);
for (let i = 0; i <= GAMMA_LUT_SIZE; i++) {
  const lin = i / GAMMA_LUT_SIZE;
  const srgb = lin <= 0.0031308 ? 12.92 * lin : 1.055 * Math.pow(lin, 1 / 2.4) - 0.055;
  GAMMA_LUT[i] = Math.max(0, Math.min(255, Math.round(srgb * 255)));
}

/**
 * High-speed Kubelka-Munk spectral mix writing straight to an RGB buffer/tuple.
 * Called tens of thousands of times per second inside the ceramic bowl fluid renderer.
 */
export function mixPigmentsFastRGB(
  r: number,
  y: number,
  b: number,
  w: number,
  k: number,
  out: Uint8ClampedArray,
  offset: number
): void {
  const cr = r * STRENGTH_ARR[0];
  const cy = y * STRENGTH_ARR[1];
  const cb = b * STRENGTH_ARR[2];
  const cw = w * STRENGTH_ARR[3];
  const ck = k * STRENGTH_ARR[4];
  const total = cr + cy + cb + cw + ck;

  if (total <= 1e-6) {
    out[offset] = 242;
    out[offset + 1] = 240;
    out[offset + 2] = 234;
    return;
  }

  const inv = 1 / total;
  const nr = cr * inv;
  const ny = cy * inv;
  const nb = cb * inv;
  const nw = cw * inv;
  const nk = ck * inv;

  const ksR = PIGMENT_KS[0];
  const ksY = PIGMENT_KS[1];
  const ksB = PIGMENT_KS[2];
  const ksW = PIGMENT_KS[3];
  const ksK = PIGMENT_KS[4];

  let linR = 0;
  let linG = 0;
  let linB = 0;

  for (let i = 0; i < BANDS; i++) {
    const m = nr * ksR[i] + ny * ksY[i] + nb * ksB[i] + nw * ksW[i] + nk * ksK[i];
    // Saunderson-like Kubelka-Munk reflectance inversion: R = 1 + M - sqrt(M^2 + 2M)
    const refl = 1 + m - Math.sqrt(m * m + 2 * m);
    linR += refl * W_R[i];
    linG += refl * W_G[i];
    linB += refl * W_B[i];
  }

  // Soft gamut clamp preserving chromaticity
  if (linR < 0) linR = 0;
  else if (linR > 1) linR = 1;
  if (linG < 0) linG = 0;
  else if (linG > 1) linG = 1;
  if (linB < 0) linB = 0;
  else if (linB > 1) linB = 1;

  out[offset] = GAMMA_LUT[(linR * GAMMA_LUT_SIZE) | 0];
  out[offset + 1] = GAMMA_LUT[(linG * GAMMA_LUT_SIZE) | 0];
  out[offset + 2] = GAMMA_LUT[(linB * GAMMA_LUT_SIZE) | 0];
}

export function mixPigments(recipe: PigmentRecipe): RGB {
  const buf = new Uint8ClampedArray(3);
  mixPigmentsFastRGB(recipe.red, recipe.yellow, recipe.blue, recipe.white, recipe.black, buf, 0);
  return { r: buf[0], g: buf[1], b: buf[2] };
}

export function rgbToHex(rgb: RGB): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`.toUpperCase();
}

export function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '').trim();
  const num = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function getTotalVolume(recipe: PigmentRecipe): number {
  return recipe.red + recipe.yellow + recipe.blue + recipe.white + recipe.black;
}

export function getRecipeProportions(recipe: PigmentRecipe): Record<PigmentId, number> {
  const total = getTotalVolume(recipe);
  if (total <= 0.0001) {
    return { red: 0, yellow: 0, blue: 0, white: 0, black: 0 };
  }
  return {
    red: (recipe.red / total) * 100,
    yellow: (recipe.yellow / total) * 100,
    blue: (recipe.blue / total) * 100,
    white: (recipe.white / total) * 100,
    black: (recipe.black / total) * 100,
  };
}

// Compute exact display HEX values straight from our Kubelka-Munk model so swatches always match the bowl!
export const PIGMENTS: Record<PigmentId, PigmentDefinition> = {
  red: {
    id: 'red',
    name: 'Cadmium Red',
    shortName: 'Red',
    code: 'PR108',
    hex: rgbToHex(mixPigments({ red: 1, yellow: 0, blue: 0, white: 0, black: 0 })),
    labelBandHex: '#B62224',
    labelTextHex: '#F9F6F0',
    capacityMl: 25,
    strength: PIGMENT_STRENGTH.red,
  },
  yellow: {
    id: 'yellow',
    name: 'Lemon Yellow',
    shortName: 'Yellow',
    code: 'PY35',
    hex: rgbToHex(mixPigments({ red: 0, yellow: 1, blue: 0, white: 0, black: 0 })),
    labelBandHex: '#E7B918',
    labelTextHex: '#231D08',
    capacityMl: 25,
    strength: PIGMENT_STRENGTH.yellow,
  },
  blue: {
    id: 'blue',
    name: 'Cobalt Blue',
    shortName: 'Blue',
    code: 'PB28',
    hex: rgbToHex(mixPigments({ red: 0, yellow: 0, blue: 1, white: 0, black: 0 })),
    labelBandHex: '#1A4FA8',
    labelTextHex: '#F5F7FA',
    capacityMl: 25,
    strength: PIGMENT_STRENGTH.blue,
  },
  white: {
    id: 'white',
    name: 'Titanium White',
    shortName: 'White',
    code: 'PW6',
    hex: rgbToHex(mixPigments({ red: 0, yellow: 0, blue: 0, white: 1, black: 0 })),
    labelBandHex: '#EAE7E0',
    labelTextHex: '#1D1E20',
    capacityMl: 30,
    strength: PIGMENT_STRENGTH.white,
  },
  black: {
    id: 'black',
    name: 'Ivory Black',
    shortName: 'Black',
    code: 'PBk9',
    hex: rgbToHex(mixPigments({ red: 0, yellow: 0, blue: 0, white: 0, black: 1 })),
    labelBandHex: '#1F2024',
    labelTextHex: '#F4F3EF',
    capacityMl: 20,
    strength: PIGMENT_STRENGTH.black,
  },
};

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function rgbToLab(rgb: RGB): Lab {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);

  // sRGB -> XYZ (D65)
  let x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  let y = (r * 0.2126729 + g * 0.7151522 + b * 0.0721750) / 1.0;
  let z = (r * 0.0193339 + g * 0.1191920 + b * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = f(x);
  y = f(y);
  z = f(z);

  return {
    l: 116 * y - 16,
    a: 500 * (x - y),
    b: 200 * (y - z),
  };
}

/**
 * Perceptual CIE94 color difference between two RGB colors.
 * Returns a human-intuitive match score from 0 to 100.
 */
export function deltaE94(rgb1: RGB, rgb2: RGB): number {
  const l1 = rgbToLab(rgb1);
  const l2 = rgbToLab(rgb2);
  const dL = l1.l - l2.l;
  const da = l1.a - l2.a;
  const db = l1.b - l2.b;
  const c1 = Math.sqrt(l1.a * l1.a + l1.b * l1.b);
  const c2 = Math.sqrt(l2.a * l2.a + l2.b * l2.b);
  const dC = c1 - c2;
  const dH2 = Math.max(0, da * da + db * db - dC * dC);
  const sC = 1 + 0.045 * c1;
  const sH = 1 + 0.015 * c1;
  return Math.sqrt(dL * dL + (dC / sC) ** 2 + dH2 / (sH * sH));
}

export function computeColorMatchPercent(current: RGB, target: RGB, uniformity = 1): number {
  const dE = deltaE94(current, target);
  // Smooth perceptual curve: dE <= 1.2 -> 100%, dE ~ 3.5 -> ~95%, dE ~ 10 -> ~83%, dE ~ 35 -> ~42%
  const rawScore = 100 * Math.exp(-Math.pow(dE / 44, 1.18));
  // Stirring reward: unmixed streaky paint loses up to 18% until stirred smooth!
  const mixFactor = 0.82 + 0.18 * Math.min(1, Math.max(0, uniformity));
  return Math.max(0, Math.min(100, Math.round(rawScore * mixFactor * 10) / 10));
}

export interface ChallengeTarget {
  id: string;
  level: number;
  name: string;
  difficulty: 'Easy' | 'Medium' | 'Hard' | 'Master';
  recipe: PigmentRecipe;
  rgb: RGB;
  hex: string;
  tip: string;
}

const CURATED_TARGETS: Array<{
  id: string;
  name: string;
  difficulty: 'Easy' | 'Medium' | 'Hard' | 'Master';
  recipe: PigmentRecipe;
  tip: string;
}> = [
  {
    id: 'blossom-pink',
    name: 'Blossom Pink',
    difficulty: 'Easy',
    recipe: { red: 1.4, yellow: 0, blue: 0, white: 5.5, black: 0 },
    tip: 'Soften Cadmium Red generously with Titanium White.',
  },
  {
    id: 'sky-blue',
    name: 'Sky Blue',
    difficulty: 'Easy',
    recipe: { red: 0, yellow: 0, blue: 1.2, white: 5.6, black: 0 },
    tip: 'Cool Cobalt Blue lifted with plenty of white.',
  },
  {
    id: 'marigold-orange',
    name: 'Marigold Orange',
    difficulty: 'Easy',
    recipe: { red: 2.0, yellow: 4.5, blue: 0, white: 0.4, black: 0 },
    tip: 'Warm yellow leads, tinted with red and a tiny lift of white.',
  },
  {
    id: 'fresh-meadow',
    name: 'Meadow Green',
    difficulty: 'Medium',
    recipe: { red: 0, yellow: 4.2, blue: 1.4, white: 0.6, black: 0 },
    tip: 'Let yellow dominate blue to keep the green bright and lively.',
  },
  {
    id: 'lavender',
    name: 'Lavender',
    difficulty: 'Medium',
    recipe: { red: 1.2, yellow: 0, blue: 1.1, white: 6.2, black: 0 },
    tip: 'Balance red and blue into violet, then brighten strongly with white.',
  },
  {
    id: 'terracotta',
    name: 'Terracotta',
    difficulty: 'Medium',
    recipe: { red: 3.0, yellow: 4.5, blue: 0.15, white: 3.5, black: 0.05 },
    tip: 'Warm orange softened with plenty of white and a hint of blue.',
  },
  {
    id: 'caramel-brown',
    name: 'Caramel Brown',
    difficulty: 'Hard',
    recipe: { red: 2.2, yellow: 5.5, blue: 0.45, white: 2.8, black: 0.12 },
    tip: 'Golden orange deepened with a touch of blue and white.',
  },
  {
    id: 'beige',
    name: 'Warm Beige',
    difficulty: 'Hard',
    recipe: { red: 0.35, yellow: 1.6, blue: 0.12, white: 9.0, black: 0.02 },
    tip: 'Mostly white, lightly warmed with yellow, red, and a speck of blue.',
  },
  {
    id: 'olive-green',
    name: 'Olive Green',
    difficulty: 'Hard',
    recipe: { red: 0.45, yellow: 5.2, blue: 1.85, white: 1.6, black: 0.18 },
    tip: 'Yellow-heavy green earth-toned with a touch of red and black.',
  },
  {
    id: 'navy',
    name: 'Deep Navy',
    difficulty: 'Hard',
    recipe: { red: 0.12, yellow: 0, blue: 5.5, white: 0.65, black: 0.55 },
    tip: 'Rich Cobalt Blue deepened with a controlled squeeze of Ivory Black.',
  },
  {
    id: 'sage-mist',
    name: 'Sage Mist',
    difficulty: 'Master',
    recipe: { red: 0.15, yellow: 2.1, blue: 1.15, white: 5.2, black: 0.24 },
    tip: 'Soft pastel green muted delicately with grayed tones.',
  },
  {
    id: 'dusty-plum',
    name: 'Dusty Plum',
    difficulty: 'Master',
    recipe: { red: 2.2, yellow: 0.35, blue: 1.65, white: 2.8, black: 0.25 },
    tip: 'Violet warmed with a hint of yellow and lifted with white.',
  },
];

const PROCEDURAL_NAMES = [
  'Coastal Slate', 'Honey Ochre', 'Rosewood', 'Moss Canopy', 'Storm Indigo',
  'Apricot Clay', 'Nordic Linen', 'Espresso Bark', 'Verbena Mist', 'Antique Brass',
  'Harbor Teal', 'Spiced Fig', 'Limestone', 'Copper Leaf', 'Periwinkle Dusk',
];

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function getChallengeTarget(level: number): ChallengeTarget {
  const safeLevel = Math.max(1, Math.floor(level));
  if (safeLevel <= CURATED_TARGETS.length) {
    const item = CURATED_TARGETS[safeLevel - 1];
    const rgb = mixPigments(item.recipe);
    return {
      ...item,
      level: safeLevel,
      rgb,
      hex: rgbToHex(rgb),
    };
  }

  // Infinite deterministic achievable targets generated straight from valid pigment recipes
  const rand = seededRandom(safeLevel * 7919 + 42);
  const red = Math.round(rand() * 45) / 10;
  const yellow = Math.round(rand() * 50) / 10;
  const blue = Math.round(rand() * 45) / 10;
  const white = Math.round((0.5 + rand() * 5.5) * 10) / 10;
  const black = rand() > 0.35 ? Math.round(rand() * 11) / 10 : 0;
  const recipe: PigmentRecipe = {
    red: red + yellow + blue < 1 ? 1.5 : red,
    yellow,
    blue,
    white,
    black,
  };
  const rgb = mixPigments(recipe);
  const name = PROCEDURAL_NAMES[(safeLevel - CURATED_TARGETS.length - 1) % PROCEDURAL_NAMES.length];
  return {
    id: `procedural-${safeLevel}`,
    level: safeLevel,
    name: `${name} No. ${safeLevel - CURATED_TARGETS.length}`,
    difficulty: 'Master',
    recipe,
    rgb,
    hex: rgbToHex(rgb),
    tip: 'Balance hue with the primaries first, then dial brightness with white or black.',
  };
}

export function getAllCuratedTargetsCount(): number {
  return CURATED_TARGETS.length;
}
