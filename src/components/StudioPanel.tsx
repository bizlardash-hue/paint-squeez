import React, { useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  Download,
  RotateCcw,
  Trash2,
  Undo2,
  Droplets,
} from 'lucide-react';
import {
  PIGMENTS,
  PIGMENT_ORDER,
  PigmentRecipe,
  RGB,
  getRecipeProportions,
  getTotalVolume,
  rgbToHex,
} from '../lib/pigmentMath';
import { SavedPaletteColor } from '../lib/paletteStorage';

interface StudioPanelProps {
  recipe: PigmentRecipe;
  mixedRgb: RGB;
  canUndo: boolean;
  savedPalette: SavedPaletteColor[];
  onUndo: () => void;
  onClearBowl: () => void;
  onResetAll: () => void;
  onSaveColor: (name: string) => void;
  onLoadColor: (item: SavedPaletteColor) => void;
  onDeleteColor: (id: string) => void;
  onExportCsv: () => void;
}

export const StudioPanel: React.FC<StudioPanelProps> = ({
  recipe,
  mixedRgb,
  canUndo,
  savedPalette,
  onUndo,
  onClearBowl,
  onResetAll,
  onSaveColor,
  onLoadColor,
  onDeleteColor,
  onExportCsv,
}) => {
  const [nameInput, setNameInput] = useState('');
  const [copiedField, setCopiedField] = useState<'hex' | 'rgb' | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  const hex = rgbToHex(mixedRgb);
  const rgbText = `rgb(${mixedRgb.r}, ${mixedRgb.g}, ${mixedRgb.b})`;
  const totalMl = getTotalVolume(recipe);
  const proportions = getRecipeProportions(recipe);
  const hasPaint = totalMl >= 0.05;

  const handleCopy = (field: 'hex' | 'rgb', value: string) => {
    try {
      void navigator.clipboard.writeText(value);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1400);
  };

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasPaint) return;
    const trimmed = nameInput.trim() || `Custom Mix ${savedPalette.length + 1}`;
    onSaveColor(trimmed);
    setNameInput('');
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1600);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Live Swatch & Exact Values */}
      <div>
        <div className="flex items-stretch gap-3">
          <div
            className="w-20 h-20 rounded-2xl border border-neutral-900/15 shadow-inner shrink-0 transition-colors duration-150"
            style={{
              backgroundColor: hasPaint ? hex : '#eae7e1',
            }}
            aria-label={`Current mixed paint color ${hasPaint ? hex : 'empty bowl'}`}
          />
          <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
            <div>
              <div className="text-xs text-neutral-500">Current Mixture</div>
              <div className="text-sm font-semibold text-neutral-900 tabular-nums font-mono">
                {totalMl.toFixed(2)} ml total
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handleCopy('hex', hex)}
                disabled={!hasPaint}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-900/12 text-xs font-mono font-medium text-neutral-900 hover:bg-neutral-50 disabled:opacity-40 transition-colors"
              >
                <span>{hasPaint ? hex : '#------'}</span>
                {copiedField === 'hex' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3 text-neutral-400" />
                )}
              </button>
              <button
                type="button"
                onClick={() => handleCopy('rgb', rgbText)}
                disabled={!hasPaint}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-neutral-900/12 text-[11px] font-mono text-neutral-700 hover:bg-neutral-50 disabled:opacity-40 transition-colors"
              >
                <span>{hasPaint ? `${mixedRgb.r}, ${mixedRgb.g}, ${mixedRgb.b}` : '0, 0, 0'}</span>
                {copiedField === 'rgb' && <Check className="w-3 h-3 text-emerald-600" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Workbench Actions: Undo / Clear / Reset */}
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          className="min-h-[42px] rounded-xl bg-white border border-neutral-900/12 text-xs font-semibold text-neutral-800 flex items-center justify-center gap-1.5 hover:bg-neutral-50 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
        >
          <Undo2 className="w-3.5 h-3.5" />
          <span>Undo</span>
        </button>
        <button
          type="button"
          onClick={onClearBowl}
          disabled={!hasPaint}
          className="min-h-[42px] rounded-xl bg-white border border-neutral-900/12 text-xs font-semibold text-neutral-800 flex items-center justify-center gap-1.5 hover:bg-neutral-50 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
        >
          <Droplets className="w-3.5 h-3.5" />
          <span>Clear</span>
        </button>
        <button
          type="button"
          onClick={onResetAll}
          className="min-h-[42px] rounded-xl bg-white border border-neutral-900/12 text-xs font-semibold text-neutral-800 flex items-center justify-center gap-1.5 hover:bg-neutral-50 transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset</span>
        </button>
      </div>

      {/* Pigment Proportions */}
      <div className="pt-4 border-t border-neutral-900/10">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-semibold text-neutral-900">Pigment Formula</h3>
          <span className="text-xs text-neutral-500">Kubelka–Munk</span>
        </div>

        {/* Stacked ratio bar */}
        <div className="h-2.5 w-full rounded-full overflow-hidden bg-neutral-900/8 flex">
          {hasPaint &&
            PIGMENT_ORDER.map((id) =>
              proportions[id] > 0.2 ? (
                <div
                  key={id}
                  className="h-full transition-all duration-150"
                  style={{
                    width: `${proportions[id]}%`,
                    backgroundColor: PIGMENTS[id].hex,
                  }}
                />
              ) : null
            )}
        </div>

        <div className="mt-3 flex flex-col gap-1.5">
          {PIGMENT_ORDER.map((id) => {
            const p = PIGMENTS[id];
            const ml = recipe[id];
            const pct = proportions[id];
            return (
              <div key={id} className="flex items-center justify-between text-xs py-0.5">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-3 h-3 rounded-sm border border-neutral-900/15 shrink-0"
                    style={{ backgroundColor: p.hex }}
                  />
                  <span className="font-medium text-neutral-800 truncate">{p.name}</span>
                  <span className="text-[10px] font-mono text-neutral-400">{p.code}</span>
                </div>
                <div className="font-mono tabular-nums text-neutral-700 flex items-center gap-3 shrink-0">
                  <span className="text-neutral-400 w-10 text-right">{pct.toFixed(0)}%</span>
                  <span className="w-12 text-right font-medium">{ml.toFixed(1)} ml</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Save Current Mix to Palette */}
      <form onSubmit={handleSaveSubmit} className="pt-4 border-t border-neutral-900/10">
        <label htmlFor="palette-name" className="block text-sm font-semibold text-neutral-900 mb-2">
          Save Custom Color
        </label>
        <div className="flex gap-2">
          <input
            id="palette-name"
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Name your color..."
            maxLength={32}
            className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl bg-white border border-neutral-900/15 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-neutral-900 transition-colors"
          />
          <button
            type="submit"
            disabled={!hasPaint}
            className="min-h-[42px] px-3.5 rounded-xl bg-neutral-900 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-neutral-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
          >
            {savedToast ? <Check className="w-4 h-4" /> : <BookmarkPlus className="w-4 h-4" />}
            <span>{savedToast ? 'Saved' : 'Save'}</span>
          </button>
        </div>
      </form>

      {/* Saved Palette Library */}
      <div className="pt-4 border-t border-neutral-900/10">
        <div className="flex items-center justify-between mb-2.5">
          <h3 className="text-sm font-semibold text-neutral-900">
            Saved Palette{' '}
            <span className="font-mono text-xs font-normal text-neutral-500">
              {savedPalette.length}
            </span>
          </h3>
          <button
            type="button"
            onClick={onExportCsv}
            disabled={savedPalette.length === 0 && !hasPaint}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-700 hover:text-neutral-950 disabled:opacity-35 disabled:cursor-not-allowed px-2 py-1 rounded-lg hover:bg-neutral-900/5 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>

        {savedPalette.length === 0 ? (
          <p className="text-xs text-neutral-500 leading-relaxed py-2">
            Mix a color and save it here to keep your recipe locally and reload it anytime.
          </p>
        ) : (
          <div className="flex flex-col gap-1.5 max-h-[240px] overflow-y-auto pr-0.5">
            {savedPalette.map((item) => (
              <div
                key={item.id}
                className="flex items-center gap-2.5 p-2 rounded-xl bg-white border border-neutral-900/8 hover:border-neutral-900/20 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onLoadColor(item)}
                  className="flex-1 min-w-0 flex items-center gap-2.5 text-left"
                  title="Reload this recipe into the mixing bowl"
                >
                  <span
                    className="w-9 h-9 rounded-lg border border-neutral-900/15 shrink-0"
                    style={{ backgroundColor: item.hex }}
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-neutral-900 truncate">
                      {item.name}
                    </span>
                    <span className="block text-[11px] font-mono text-neutral-500">
                      {item.hex} · {getTotalVolume(item.recipe).toFixed(1)} ml
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteColor(item.id)}
                  aria-label={`Delete ${item.name}`}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
