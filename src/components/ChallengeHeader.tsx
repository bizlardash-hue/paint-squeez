import React, { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Lightbulb, Sparkles } from 'lucide-react';
import {
  ChallengeTarget,
  PIGMENTS,
  PIGMENT_ORDER,
  RGB,
  getRecipeProportions,
  rgbToHex,
} from '../lib/pigmentMath';

interface ChallengeHeaderProps {
  target: ChallengeTarget;
  currentRgb: RGB;
  matchPercent: number;
  hasPaint: boolean;
  uniformity: number;
  bestScore?: number;
  isCompleted: boolean;
  onPrevLevel: () => void;
  onNextLevel: () => void;
}

export const ChallengeHeader: React.FC<ChallengeHeaderProps> = ({
  target,
  currentRgb,
  matchPercent,
  hasPaint,
  uniformity,
  bestScore,
  isCompleted,
  onPrevLevel,
  onNextLevel,
}) => {
  const [showHint, setShowHint] = useState(false);
  const currentHex = rgbToHex(currentRgb);
  const targetProps = getRecipeProportions(target.recipe);
  const matched = matchPercent >= 95 && hasPaint;

  return (
    <div className="w-full max-w-[460px] mx-auto px-3 pt-2 pb-1">
      <div className="bg-white/88 backdrop-blur-md rounded-2xl border border-neutral-900/10 shadow-[0_8px_28px_rgba(24,22,19,0.08)] p-3 sm:p-3.5">
        <div className="flex items-center gap-3">
          {/* Split Swatch: Target (left) vs Live Mix (right when poured) */}
          <div className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-xl overflow-hidden shrink-0 border border-neutral-900/15 shadow-inner flex">
            <div
              className="flex-1 h-full transition-colors duration-200"
              style={{ backgroundColor: target.hex }}
              title={`Target: ${target.name} (${target.hex})`}
            />
            {hasPaint && (
              <div
                className="w-1/2 h-full border-l border-white/50 transition-colors duration-150"
                style={{ backgroundColor: currentHex }}
                title={`Your mix: ${currentHex}`}
              />
            )}
          </div>

          {/* Target Metadata & Live Score */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] text-neutral-500 flex items-center gap-1.5 truncate">
                <span className="font-medium text-neutral-700">Level {target.level}</span>
                <span aria-hidden="true">·</span>
                <span>{target.difficulty}</span>
                {isCompleted && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-700 font-medium inline-flex items-center gap-0.5">
                      <Check className="w-3 h-3" /> Matched
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={onPrevLevel}
                  disabled={target.level <= 1}
                  aria-label="Previous level"
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-900/5 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onNextLevel}
                  aria-label="Next level"
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-900/5 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex items-baseline justify-between gap-2 mt-0.5">
              <h2 className="text-base sm:text-lg font-bold tracking-tight text-neutral-900 truncate">
                {target.name}
              </h2>
              <div
                className={`font-mono tabular-nums text-lg sm:text-xl font-semibold leading-none shrink-0 ${
                  matched
                    ? 'text-emerald-700'
                    : matchPercent >= 82
                      ? 'text-amber-700'
                      : 'text-neutral-900'
                }`}
              >
                {hasPaint ? `${matchPercent.toFixed(1)}%` : '0.0%'}
              </div>
            </div>

            {/* Live Match Progress Meter */}
            <div className="mt-2 h-1.5 w-full rounded-full bg-neutral-900/10 overflow-hidden relative">
              {/* 95% pass threshold tick */}
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-neutral-900/40 z-10"
                style={{ left: '95%' }}
                title="95% match goal"
              />
              <div
                className={`h-full rounded-full transition-all duration-150 ${
                  matched
                    ? 'bg-emerald-600'
                    : matchPercent >= 82
                      ? 'bg-amber-500'
                      : 'bg-neutral-800'
                }`}
                style={{ width: `${hasPaint ? Math.min(100, matchPercent) : 0}%` }}
              />
            </div>
          </div>
        </div>

        {/* Quiet Footer Strip: Hint toggle + goal */}
        <div className="mt-2.5 pt-2 border-t border-neutral-900/8 flex items-center justify-between gap-2 text-[11px]">
          <div className="text-neutral-500 truncate">
            {hasPaint && uniformity < 0.85
              ? 'Stir bowl to boost match accuracy'
              : bestScore !== undefined && bestScore > 0
                ? `Best ${bestScore.toFixed(1)}% · Goal 95%`
                : 'Match 95% or higher to pass'}
          </div>
          <button
            type="button"
            onClick={() => setShowHint((h) => !h)}
            className="inline-flex items-center gap-1 text-neutral-700 hover:text-neutral-950 font-medium shrink-0 px-1.5 py-0.5 rounded-md hover:bg-neutral-900/5 transition-colors whitespace-nowrap"
          >
            <Lightbulb className="w-3.5 h-3.5" />
            <span>{showHint ? 'Hide Hint' : 'Hint'}</span>
          </button>
        </div>

        {showHint && (
          <div className="mt-2 pt-2 border-t border-neutral-900/8 text-xs text-neutral-700 animate-pop-in">
            <p className="leading-snug">{target.tip}</p>
            <div className="mt-1.5 flex items-center gap-1 h-2 rounded-full overflow-hidden bg-neutral-200/70">
              {PIGMENT_ORDER.map((id) =>
                targetProps[id] > 0.5 ? (
                  <div
                    key={id}
                    style={{
                      width: `${targetProps[id]}%`,
                      backgroundColor: PIGMENTS[id].hex,
                    }}
                    className="h-full"
                    title={`${PIGMENTS[id].shortName}: ~${Math.round(targetProps[id])}%`}
                  />
                ) : null
              )}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-neutral-500 font-mono">
              {PIGMENT_ORDER.map((id) =>
                targetProps[id] >= 2 ? (
                  <span key={id}>
                    {PIGMENTS[id].shortName} {Math.round(targetProps[id])}%
                  </span>
                ) : null
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface SuccessOverlayProps {
  target: ChallengeTarget;
  matchPercent: number;
  currentRgb: RGB;
  onNextLevel: () => void;
  onKeepMixing: () => void;
}

export const ChallengeSuccessModal: React.FC<SuccessOverlayProps> = ({
  target,
  matchPercent,
  currentRgb,
  onNextLevel,
  onKeepMixing,
}) => {
  const currentHex = rgbToHex(currentRgb);
  const particles = Array.from({ length: 18 }).map((_, i) => {
    const angle = (i / 18) * Math.PI * 2 + (i % 2) * 0.14;
    const dist = 78 + (i % 3) * 34;
    const colors = [target.hex, currentHex, '#E7B918', '#B62224', '#1A4FA8', '#FFFFFF'];
    return {
      tx: `${Math.cos(angle) * dist}px`,
      ty: `${Math.sin(angle) * dist}px`,
      rot: `${(i % 2 === 0 ? 1 : -1) * (40 + i * 11)}deg`,
      color: colors[i % colors.length],
      size: 6 + (i % 3) * 3,
    };
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-neutral-950/35 backdrop-blur-[2px]">
      <div className="relative bg-[#f7f6f2] rounded-3xl border border-neutral-900/12 shadow-[0_24px_64px_rgba(20,18,15,0.28)] p-6 w-full max-w-sm text-center animate-pop-in overflow-visible">
        {/* Radial pigment celebration burst */}
        <div className="absolute left-1/2 top-1/2 w-0 h-0 pointer-events-none" aria-hidden="true">
          {particles.map((p, idx) => (
            <span
              key={idx}
              className="absolute block rounded-full animate-celebrate-burst shadow-xs"
              style={
                {
                  width: `${p.size}px`,
                  height: `${p.size}px`,
                  backgroundColor: p.color,
                  border: p.color === '#FFFFFF' ? '1px solid rgba(0,0,0,0.12)' : 'none',
                  '--tx': p.tx,
                  '--ty': p.ty,
                  '--rot': p.rot,
                } as React.CSSProperties
              }
            />
          ))}
        </div>

        <div className="mx-auto w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-md mb-3">
          <Sparkles className="w-6 h-6" />
        </div>

        <p className="text-xs font-medium text-emerald-700 tracking-wide">
          Level {target.level} Complete
        </p>
        <h3 className="text-2xl font-extrabold tracking-tight text-neutral-900 mt-0.5">
          {target.name}
        </h3>
        <p className="font-mono tabular-nums text-3xl font-bold text-neutral-900 mt-2">
          {matchPercent.toFixed(1)}%
        </p>

        {/* Side-by-side comparison swatches */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 text-left">
          <div className="rounded-xl overflow-hidden border border-neutral-900/12 bg-white">
            <div className="h-14 w-full" style={{ backgroundColor: target.hex }} />
            <div className="px-2.5 py-1.5 text-[11px]">
              <div className="text-neutral-500">Target</div>
              <div className="font-mono font-medium text-neutral-900">{target.hex}</div>
            </div>
          </div>
          <div className="rounded-xl overflow-hidden border border-neutral-900/12 bg-white">
            <div className="h-14 w-full" style={{ backgroundColor: currentHex }} />
            <div className="px-2.5 py-1.5 text-[11px]">
              <div className="text-neutral-500">Your Mix</div>
              <div className="font-mono font-medium text-neutral-900">{currentHex}</div>
            </div>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            onClick={onNextLevel}
            className="w-full min-h-[48px] rounded-xl bg-neutral-900 text-white font-semibold text-sm hover:bg-neutral-800 active:scale-[0.98] transition-all shadow-sm"
          >
            Next Level
          </button>
          <button
            type="button"
            onClick={onKeepMixing}
            className="w-full min-h-[42px] rounded-xl text-neutral-700 font-medium text-sm hover:bg-neutral-900/5 transition-colors"
          >
            Keep Mixing
          </button>
        </div>
      </div>
    </div>
  );
};
