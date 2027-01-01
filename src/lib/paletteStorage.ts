import { PigmentRecipe, getRecipeProportions, getTotalVolume } from './pigmentMath';

export interface SavedPaletteColor {
  id: string;
  name: string;
  hex: string;
  rgb: { r: number; g: number; b: number };
  recipe: PigmentRecipe;
  createdAt: string;
}

export interface ChallengeProgress {
  currentLevel: number;
  completedLevels: number[];
  bestScores: Record<number, number>;
}

const PALETTE_KEY = 'paintlab_saved_palette_v1';
const CHALLENGE_KEY = 'paintlab_challenge_progress_v1';

const DEFAULT_PROGRESS: ChallengeProgress = {
  currentLevel: 1,
  completedLevels: [],
  bestScores: {},
};

export function loadSavedPalette(): SavedPaletteColor[] {
  try {
    const raw = localStorage.getItem(PALETTE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePaletteToStorage(palette: SavedPaletteColor[]): void {
  try {
    localStorage.setItem(PALETTE_KEY, JSON.stringify(palette));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadChallengeProgress(): ChallengeProgress {
  try {
    const raw = localStorage.getItem(CHALLENGE_KEY);
    if (!raw) return DEFAULT_PROGRESS;
    const parsed = JSON.parse(raw);
    return {
      currentLevel: Number(parsed?.currentLevel) || 1,
      completedLevels: Array.isArray(parsed?.completedLevels) ? parsed.completedLevels : [],
      bestScores: parsed?.bestScores && typeof parsed.bestScores === 'object' ? parsed.bestScores : {},
    };
  } catch {
    return DEFAULT_PROGRESS;
  }
}

export function saveChallengeProgress(progress: ChallengeProgress): void {
  try {
    localStorage.setItem(CHALLENGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportRecipesToCsv(items: SavedPaletteColor[], currentMix?: SavedPaletteColor | null): void {
  const rows: SavedPaletteColor[] = currentMix ? [currentMix, ...items] : items;
  if (rows.length === 0) return;

  const headers = [
    'Name',
    'HEX',
    'RGB',
    'Total (ml)',
    'Red (ml)',
    'Yellow (ml)',
    'Blue (ml)',
    'White (ml)',
    'Black (ml)',
    'Red (%)',
    'Yellow (%)',
    'Blue (%)',
    'White (%)',
    'Black (%)',
    'Saved At',
  ];

  const lines = [headers.join(',')];
  for (const item of rows) {
    const total = getTotalVolume(item.recipe);
    const props = getRecipeProportions(item.recipe);
    lines.push(
      [
        escapeCsvCell(item.name),
        escapeCsvCell(item.hex),
        escapeCsvCell(`rgb(${item.rgb.r}, ${item.rgb.g}, ${item.rgb.b})`),
        total.toFixed(2),
        item.recipe.red.toFixed(2),
        item.recipe.yellow.toFixed(2),
        item.recipe.blue.toFixed(2),
        item.recipe.white.toFixed(2),
        item.recipe.black.toFixed(2),
        props.red.toFixed(1),
        props.yellow.toFixed(1),
        props.blue.toFixed(1),
        props.white.toFixed(1),
        props.black.toFixed(1),
        escapeCsvCell(item.createdAt),
      ].join(',')
    );
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `paint-lab-recipes-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
