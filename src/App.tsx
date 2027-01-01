import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Droplets,
  Eye,
  Palette,
  RotateCcw,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  EMPTY_RECIPE,
  PigmentId,
  PigmentRecipe,
  RGB,
  computeColorMatchPercent,
  getAllCuratedTargetsCount,
  getChallengeTarget,
  getTotalVolume,
  mixPigments,
  rgbToHex,
} from './lib/pigmentMath';
import {
  ChallengeProgress,
  SavedPaletteColor,
  exportRecipesToCsv,
  loadChallengeProgress,
  loadSavedPalette,
  saveChallengeProgress,
  savePaletteToStorage,
} from './lib/paletteStorage';
import { studioAudio } from './lib/audioEngine';
import { MixingWorkbench, MixingWorkbenchHandle } from './components/MixingWorkbench';
import { ChallengeHeader, ChallengeSuccessModal } from './components/ChallengeHeader';
import { StudioPanel } from './components/StudioPanel';
import { PreviewPanel } from './components/PreviewPanel';

type AppMode = 'challenge' | 'studio' | 'preview';

export default function App() {
  const workbenchRef = useRef<MixingWorkbenchHandle | null>(null);

  const [mode, setMode] = useState<AppMode>('challenge');
  const [recipe, setRecipe] = useState<PigmentRecipe>({ ...EMPTY_RECIPE });
  const [history, setHistory] = useState<PigmentRecipe[]>([]);
  const [mixedRgb, setMixedRgb] = useState<RGB>(() => mixPigments(EMPTY_RECIPE));
  const [uniformity, setUniformity] = useState(1);
  const [soundOn, setSoundOn] = useState(true);

  const [savedPalette, setSavedPalette] = useState<SavedPaletteColor[]>(() => loadSavedPalette());
  const [progress, setProgress] = useState<ChallengeProgress>(() => loadChallengeProgress());

  const [celebratedLevel, setCelebratedLevel] = useState<number | null>(null);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [savedMixNotice, setSavedMixNotice] = useState(false);

  const target = useMemo(() => getChallengeTarget(progress.currentLevel), [progress.currentLevel]);
  const totalMl = useMemo(() => getTotalVolume(recipe), [recipe]);
  const hasPaint = totalMl >= 0.05;

  const matchPercent = useMemo(() => {
    if (!hasPaint) return 0;
    return computeColorMatchPercent(mixedRgb, target.rgb, uniformity);
  }, [hasPaint, mixedRgb, target.rgb, uniformity]);

  // Persist sound toggle
  useEffect(() => {
    studioAudio.setEnabled(soundOn);
  }, [soundOn]);

  // Persist saved palette locally
  useEffect(() => {
    savePaletteToStorage(savedPalette);
  }, [savedPalette]);

  // Persist challenge progress locally
  useEffect(() => {
    saveChallengeProgress(progress);
  }, [progress]);

  // Track best score & trigger celebratory success modal at >= 95% match
  useEffect(() => {
    if (mode !== 'challenge' || !hasPaint) return;
    if (matchPercent >= 95 && uniformity >= 0.52) {
      setProgress((prev) => {
        const currentBest = prev.bestScores[target.level] ?? 0;
        const alreadyCompleted = prev.completedLevels.includes(target.level);
        if (matchPercent <= currentBest && alreadyCompleted) return prev;
        return {
          ...prev,
          completedLevels: alreadyCompleted
            ? prev.completedLevels
            : [...prev.completedLevels, target.level],
          bestScores: {
            ...prev.bestScores,
            [target.level]: Math.max(currentBest, matchPercent),
          },
        };
      });

      if (celebratedLevel !== target.level) {
        setCelebratedLevel(target.level);
        setShowSuccessModal(true);
        studioAudio.playSuccess();
      }
    }
  }, [matchPercent, uniformity, mode, hasPaint, target.level, celebratedLevel]);

  const handleAddPigment = useCallback((pigment: PigmentId, ml: number) => {
    setRecipe((prev) => {
      const next = { ...prev, [pigment]: Math.round((prev[pigment] + ml) * 1000) / 1000 };
      setMixedRgb(mixPigments(next));
      return next;
    });
  }, []);

  const handleSqueezeCommit = useCallback((beforeRecipe: PigmentRecipe) => {
    setHistory((prev) => [...prev.slice(-19), beforeRecipe]);
  }, []);

  const handleMixStateChange = useCallback((rgb: RGB, nextUniformity: number) => {
    setMixedRgb(rgb);
    setUniformity(nextUniformity);
  }, []);

  const handleClearBowl = useCallback(() => {
    if (hasPaint) {
      setHistory((prev) => [...prev.slice(-19), { ...recipe }]);
    }
    setRecipe({ ...EMPTY_RECIPE });
    setMixedRgb(mixPigments(EMPTY_RECIPE));
    setUniformity(1);
    setShowSuccessModal(false);
    setCelebratedLevel(null);
    workbenchRef.current?.clearBowl();
  }, [hasPaint, recipe]);

  const handleUndo = useCallback(() => {
    if (history.length === 0) return;
    const prevRecipe = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    setRecipe(prevRecipe);
    setMixedRgb(mixPigments(prevRecipe));
    setShowSuccessModal(false);
    workbenchRef.current?.setMixInstant(prevRecipe, false);
  }, [history]);

  const handleResetAll = useCallback(() => {
    setHistory([]);
    setRecipe({ ...EMPTY_RECIPE });
    setMixedRgb(mixPigments(EMPTY_RECIPE));
    setUniformity(1);
    setShowSuccessModal(false);
    setCelebratedLevel(null);
    workbenchRef.current?.clearBowl();
  }, []);

  const handleSaveColor = useCallback(
    (name: string) => {
      if (!hasPaint) return;
      const entry: SavedPaletteColor = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        hex: rgbToHex(mixedRgb),
        rgb: { ...mixedRgb },
        recipe: { ...recipe },
        createdAt: new Date().toISOString().slice(0, 10),
      };
      setSavedPalette((prev) => [entry, ...prev]);
    },
    [hasPaint, mixedRgb, recipe]
  );

  const handleLoadColor = useCallback(
    (item: SavedPaletteColor) => {
      if (hasPaint) {
        setHistory((prev) => [...prev.slice(-19), { ...recipe }]);
      }
      const loaded = { ...item.recipe };
      setRecipe(loaded);
      setMixedRgb(mixPigments(loaded));
      setUniformity(1);
      workbenchRef.current?.setMixInstant(loaded, false);
      if (mode === 'preview') setMode('studio');
    },
    [hasPaint, mode, recipe]
  );

  const handleDeleteColor = useCallback((id: string) => {
    setSavedPalette((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleExportCsv = useCallback(() => {
    const currentMix: SavedPaletteColor | null = hasPaint
      ? {
          id: 'current-mix',
          name: 'Current Bowl Mix',
          hex: rgbToHex(mixedRgb),
          rgb: { ...mixedRgb },
          recipe: { ...recipe },
          createdAt: new Date().toISOString().slice(0, 10),
        }
      : null;
    exportRecipesToCsv(savedPalette, currentMix);
  }, [hasPaint, mixedRgb, recipe, savedPalette]);

  const goToLevel = useCallback((lvl: number) => {
    const nextLvl = Math.max(1, lvl);
    setProgress((prev) => ({ ...prev, currentLevel: nextLvl }));
    setHistory([]);
    setRecipe({ ...EMPTY_RECIPE });
    setMixedRgb(mixPigments(EMPTY_RECIPE));
    setUniformity(1);
    setShowSuccessModal(false);
    setCelebratedLevel(null);
    workbenchRef.current?.clearBowl();
  }, []);

  const curatedCount = getAllCuratedTargetsCount();

  return (
    <div className="min-h-dvh w-full studio-workbench-bg flex flex-col text-neutral-900">
      {/* Compact Single-Row Top Bar (mobile height cap <= 52px) */}
      <header className="relative z-40 shrink-0 h-12 sm:h-14 px-3 sm:px-6 flex items-center justify-between gap-3 border-b border-neutral-900/8 bg-[#f4f3ef]/80 backdrop-blur-md">
        <span className="text-base sm:text-lg font-extrabold tracking-tight text-neutral-900 whitespace-nowrap shrink-0">
          Paint Lab
        </span>

        {/* Functional Mode Segmented Control */}
        <nav
          aria-label="Workspace modes"
          className="flex items-center gap-0.5 p-0.5 rounded-xl bg-neutral-900/7"
        >
          {(
            [
              { id: 'challenge', label: 'Challenge', icon: Trophy },
              { id: 'studio', label: 'Studio', icon: Palette },
              { id: 'preview', label: 'Preview', icon: Eye },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMode(item.id)}
                className={`min-h-[34px] px-2.5 sm:px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setSoundOn((s) => !s)}
          aria-label={soundOn ? 'Mute studio sounds' : 'Enable studio sounds'}
          className="w-9 h-9 rounded-xl flex items-center justify-center text-neutral-700 hover:bg-neutral-900/6 transition-colors shrink-0"
        >
          {soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-neutral-400" />}
        </button>
      </header>

      {/* Main Responsive Content Area */}
      <main className="relative z-10 flex-1 w-full max-w-[1280px] mx-auto flex flex-col lg:grid lg:grid-cols-[minmax(0,1.2fr)_410px] lg:gap-8 lg:px-6 lg:py-5">
        {/* LEFT COLUMN: Interactive Physical Paint Workbench */}
        <section
          aria-label="Paint mixing workbench"
          className={`${
            mode === 'preview' ? 'hidden lg:flex' : 'flex'
          } flex-col items-center justify-between lg:justify-start lg:gap-3 w-full pt-1 pb-2 lg:py-0`}
        >
          {/* Active Challenge Target Card */}
          {mode === 'challenge' && (
            <ChallengeHeader
              target={target}
              currentRgb={mixedRgb}
              matchPercent={matchPercent}
              hasPaint={hasPaint}
              uniformity={uniformity}
              bestScore={progress.bestScores[target.level]}
              isCompleted={progress.completedLevels.includes(target.level)}
              onPrevLevel={() => goToLevel(progress.currentLevel - 1)}
              onNextLevel={() => goToLevel(progress.currentLevel + 1)}
            />
          )}

          {/* In Studio mode on mobile, show compact live swatch + hex strip right above tubes */}
          {mode === 'studio' && (
            <div className="w-full max-w-[460px] mx-auto px-3 pt-1.5 pb-0.5 lg:hidden">
              <div className="flex items-center justify-between gap-2.5 bg-white/82 backdrop-blur-md rounded-2xl border border-neutral-900/10 px-3 py-2 shadow-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-9 h-9 rounded-lg border border-neutral-900/15 shrink-0"
                    style={{ backgroundColor: hasPaint ? rgbToHex(mixedRgb) : '#eae7e1' }}
                  />
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-semibold text-neutral-900 leading-tight">
                      {hasPaint ? rgbToHex(mixedRgb) : 'Empty bowl'}
                    </div>
                    <div className="font-mono text-[10px] text-neutral-500 tabular-nums">
                      {hasPaint
                        ? `${mixedRgb.r}, ${mixedRgb.g}, ${mixedRgb.b} · ${totalMl.toFixed(1)} ml`
                        : 'Squeeze tubes to begin'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={history.length === 0}
                    aria-label="Undo last squeeze"
                    className="w-9 h-9 rounded-lg bg-neutral-900/5 flex items-center justify-center text-neutral-700 disabled:opacity-30"
                  >
                    <Undo2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleClearBowl}
                    disabled={!hasPaint}
                    aria-label="Clear mixing bowl"
                    className="w-9 h-9 rounded-lg bg-neutral-900/5 flex items-center justify-center text-neutral-700 disabled:opacity-30"
                  >
                    <Droplets className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Centerpiece: 5 Curved Realistic Metal Tubes + Falling Streams + Glazed Ceramic Bowl */}
          <div className="w-full flex-1 flex flex-col items-center justify-center lg:justify-start lg:mt-2">
            <MixingWorkbench
              ref={workbenchRef}
              recipe={recipe}
              onAddPigment={handleAddPigment}
              onSqueezeCommit={handleSqueezeCommit}
              onMixStateChange={handleMixStateChange}
              showHintTip={!hasPaint}
            />
          </div>

          {/* Quick Bottom Workbench Controls (Mobile + Desktop) */}
          <div className="w-full max-w-[460px] mx-auto px-3 pt-1 pb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleUndo}
                disabled={history.length === 0}
                className="min-h-[42px] px-3 rounded-xl bg-white/85 border border-neutral-900/12 text-xs font-semibold text-neutral-800 inline-flex items-center gap-1.5 hover:bg-white disabled:opacity-35 disabled:cursor-not-allowed transition-colors shadow-xs"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                onClick={handleClearBowl}
                disabled={!hasPaint}
                className="min-h-[42px] px-3 rounded-xl bg-white/85 border border-neutral-900/12 text-xs font-semibold text-neutral-800 inline-flex items-center gap-1.5 hover:bg-white disabled:opacity-35 disabled:cursor-not-allowed transition-colors shadow-xs"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear Bowl</span>
              </button>
            </div>

            {mode === 'challenge' && (
              <button
                type="button"
                onClick={() => setMode('preview')}
                className="min-h-[42px] px-3.5 rounded-xl bg-neutral-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-neutral-800 transition-colors shadow-xs whitespace-nowrap"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Try on Room/Car</span>
              </button>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN (Desktop Docked Panel) / Secondary Scroll Area (Mobile) */}
        <aside
          className={`${
            mode === 'challenge' ? 'hidden lg:block' : 'block'
          } w-full px-3 pb-8 pt-2 lg:p-0`}
        >
          <div className="bg-[#f6f5f1]/90 backdrop-blur-md rounded-3xl border border-neutral-900/10 shadow-[0_12px_36px_rgba(24,22,19,0.08)] p-4 sm:p-5 lg:sticky lg:top-20">
            {mode === 'preview' ? (
              <PreviewPanel
                mixedRgb={mixedRgb}
                hasPaint={hasPaint}
                savedPalette={savedPalette}
              />
            ) : mode === 'studio' ? (
              <StudioPanel
                recipe={recipe}
                mixedRgb={mixedRgb}
                canUndo={history.length > 0}
                savedPalette={savedPalette}
                onUndo={handleUndo}
                onClearBowl={handleClearBowl}
                onResetAll={handleResetAll}
                onSaveColor={handleSaveColor}
                onLoadColor={handleLoadColor}
                onDeleteColor={handleDeleteColor}
                onExportCsv={handleExportCsv}
              />
            ) : (
              /* Desktop Challenge Side Deck */
              <div className="flex flex-col gap-5">
                <div>
                  <h3 className="text-sm font-semibold text-neutral-900">Challenge Progress</h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    {progress.completedLevels.length} of {curatedCount} studio shades matched
                  </p>

                  <div className="mt-3 grid grid-cols-4 gap-2">
                    {Array.from({ length: curatedCount }).map((_, idx) => {
                      const lvl = idx + 1;
                      const t = getChallengeTarget(lvl);
                      const done = progress.completedLevels.includes(lvl);
                      const active = progress.currentLevel === lvl;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => goToLevel(lvl)}
                          title={`Level ${lvl}: ${t.name}`}
                          className={`relative p-1.5 rounded-xl border text-left transition-all ${
                            active
                              ? 'border-neutral-900 bg-white shadow-xs'
                              : 'border-neutral-900/10 bg-white/60 hover:bg-white'
                          }`}
                        >
                          <div
                            className="h-8 w-full rounded-lg border border-neutral-900/10"
                            style={{ backgroundColor: t.hex }}
                          />
                          <div className="mt-1 flex items-center justify-between text-[10px] font-mono">
                            <span className="text-neutral-700 font-medium">L{lvl}</span>
                            {done && <Check className="w-3 h-3 text-emerald-700" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Mix Inspector tucked neatly inside Challenge Deck on Desktop */}
                <div className="pt-4 border-t border-neutral-900/10">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-neutral-800">Current Bowl</span>
                    <span className="font-mono text-xs tabular-nums text-neutral-500">
                      {hasPaint ? rgbToHex(mixedRgb) : 'Empty'}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        handleSaveColor(`${target.name} Mix`);
                        setSavedMixNotice(true);
                        setTimeout(() => setSavedMixNotice(false), 1500);
                      }}
                      disabled={!hasPaint}
                      className="flex-1 min-h-[40px] rounded-xl bg-white border border-neutral-900/12 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-35 transition-colors inline-flex items-center justify-center gap-1"
                    >
                      {savedMixNotice ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Saved</span>
                        </>
                      ) : (
                        <span>Save Mix</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('preview')}
                      className="flex-1 min-h-[40px] rounded-xl bg-neutral-900 text-white text-xs font-semibold hover:bg-neutral-800 transition-colors"
                    >
                      Preview Surface
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </aside>
      </main>

      {/* Success Celebration Overlay at >= 95% match */}
      {showSuccessModal && (
        <ChallengeSuccessModal
          target={target}
          matchPercent={matchPercent}
          currentRgb={mixedRgb}
          onNextLevel={() => goToLevel(progress.currentLevel + 1)}
          onKeepMixing={() => setShowSuccessModal(false)}
        />
      )}
    </div>
  );
}
