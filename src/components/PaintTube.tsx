import React, { useCallback, useRef } from 'react';
import { PigmentDefinition, PigmentId } from '../lib/pigmentMath';

interface PaintTubeProps {
  pigment: PigmentDefinition;
  usedMl: number;
  isSqueezing: boolean;
  pressAmount: number; // 0..1 active squeeze deformation
  tiltDeg: number; // slight natural fan tilt matching the arc above the bowl
  nozzleRef: (id: PigmentId, el: HTMLDivElement | null) => void;
  onSqueezeStart: (id: PigmentId, pointerId: number) => void;
  onSqueezeEnd: (id: PigmentId, pointerId: number) => void;
  disabled?: boolean;
}

export const PaintTube: React.FC<PaintTubeProps> = ({
  pigment,
  usedMl,
  isSqueezing,
  pressAmount,
  tiltDeg,
  nozzleRef,
  onSqueezeStart,
  onSqueezeEnd,
  disabled = false,
}) => {
  const activePointerRef = useRef<number | null>(null);

  // Retained physical compression as paint is depleted from the tube
  const usedRatio = Math.min(0.85, usedMl / pigment.capacityMl);
  // Active pinch increases dramatically during press & hold
  const squeeze = Math.min(1, usedRatio * 0.58 + pressAmount * 0.55);
  const creaseOpacity = Math.min(0.92, usedRatio * 0.65 + pressAmount * 0.6);

  // Dynamic waist pinch on the SVG metallic barrel
  const pinch = 3.2 * squeeze + (isSqueezing ? 1.8 * pressAmount : 0);
  const topDrop = usedRatio * 9 + pressAmount * 3.5; // slight crimp roll/compression as tube empties
  const leftWaist = 11 + pinch;
  const rightWaist = 61 - pinch;

  const bodyPath = `
    M 9 ${12 + topDrop}
    L 63 ${12 + topDrop}
    C ${63 - pinch * 0.45} ${40 + topDrop * 0.5}, ${rightWaist} 66, 56 98
    C 55 106, 48 112, 43 114
    L 29 114
    C 24 112, 17 106, 16 98
    C ${leftWaist} 66, ${9 + pinch * 0.45} ${40 + topDrop * 0.5}, 9 ${12 + topDrop}
    Z
  `;

  // Dynamic shadow sheen inside pinched aluminum folds
  const foldY1 = 36 + topDrop * 0.65;
  const foldY2 = 58 + topDrop * 0.45;
  const foldY3 = 82 + topDrop * 0.15;

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Fallback silently if pointer capture unavailable
      }
      activePointerRef.current = e.pointerId;
      onSqueezeStart(pigment.id, e.pointerId);
    },
    [disabled, onSqueezeStart, pigment.id]
  );

  const handlePointerUpOrCancel = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (activePointerRef.current !== null && activePointerRef.current === e.pointerId) {
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore
        }
        activePointerRef.current = null;
        onSqueezeEnd(pigment.id, e.pointerId);
      }
    },
    [onSqueezeEnd, pigment.id]
  );

  const isLightPigment = pigment.id === 'white' || pigment.id === 'yellow';
  const gradId = `tube-metal-${pigment.id}`;
  const labelGradId = `tube-label-${pigment.id}`;
  const neckGradId = `tube-neck-${pigment.id}`;
  const crimpGradId = `tube-crimp-${pigment.id}`;
  const clipId = `tube-clip-${pigment.id}`;
  const sheenId = `tube-sheen-${pigment.id}`;

  return (
    <div
      className="relative flex flex-col items-center select-none touch-none"
      style={{
        transform: `rotate(${tiltDeg}deg) scale(${isSqueezing ? 0.975 : 1})`,
        transition: isSqueezing ? 'transform 80ms ease-out' : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
      }}
    >
      <div
        role="button"
        tabIndex={0}
        aria-label={`Squeeze ${pigment.name} paint tube (${usedMl.toFixed(1)} ml used)`}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onLostPointerCapture={handlePointerUpOrCancel}
        onKeyDown={(e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            if (!e.repeat) onSqueezeStart(pigment.id, -1);
          }
        }}
        onKeyUp={(e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            onSqueezeEnd(pigment.id, -1);
          }
        }}
        className="group relative cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-neutral-900 focus-visible:ring-offset-2 rounded-2xl touch-none"
        style={{
          width: 'clamp(58px, 16.2vw, 84px)',
          filter: isSqueezing
            ? 'drop-shadow(0 8px 10px rgba(24,22,19,0.22))'
            : 'drop-shadow(0 12px 14px rgba(24,22,19,0.20)) drop-shadow(0 2px 3px rgba(24,22,19,0.12))',
        }}
      >
        <svg
          viewBox="0 0 72 138"
          className="w-full h-auto overflow-visible block pointer-events-none"
          aria-hidden="true"
        >
          <defs>
            {/* Cylindrical brushed aluminum gradient */}
            <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#6c6f75" />
              <stop offset="14%" stopColor="#b8bcc2" />
              <stop offset="28%" stopColor="#f3f4f6" />
              <stop offset="40%" stopColor="#d9dce0" />
              <stop offset="68%" stopColor="#9fa3a9" />
              <stop offset="86%" stopColor="#c5c8cd" />
              <stop offset="100%" stopColor="#5c5f65" />
            </linearGradient>

            {/* Crimp metallic highlight */}
            <linearGradient id={crimpGradId} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#777a80" />
              <stop offset="26%" stopColor="#eef0f3" />
              <stop offset="52%" stopColor="#b6bac0" />
              <stop offset="80%" stopColor="#d8dbe0" />
              <stop offset="100%" stopColor="#62656b" />
            </linearGradient>

            {/* Label cylindrical wrap lighting */}
            <linearGradient id={labelGradId} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="rgba(0,0,0,0.28)" />
              <stop offset="16%" stopColor="rgba(0,0,0,0.06)" />
              <stop offset="30%" stopColor="rgba(255,255,255,0.28)" />
              <stop offset="48%" stopColor="rgba(255,255,255,0.04)" />
              <stop offset="76%" stopColor="rgba(0,0,0,0.14)" />
              <stop offset="100%" stopColor="rgba(0,0,0,0.34)" />
            </linearGradient>

            {/* Metallic nozzle & threads */}
            <linearGradient id={neckGradId} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#54565b" />
              <stop offset="25%" stopColor="#e5e7ea" />
              <stop offset="52%" stopColor="#9fa3a8" />
              <stop offset="80%" stopColor="#cfd2d6" />
              <stop offset="100%" stopColor="#46484d" />
            </linearGradient>

            {/* Vertical specular gloss ribbon */}
            <linearGradient id={sheenId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(255,255,255,0.62)" />
              <stop offset="55%" stopColor="rgba(255,255,255,0.26)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0.05)" />
            </linearGradient>

            {/* Conical shoulder bottom darkening */}
            <linearGradient id={`tube-shoulder-shade-${pigment.id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(20,22,26,0)" />
              <stop offset="100%" stopColor="rgba(20,22,26,0.55)" />
            </linearGradient>

            <clipPath id={clipId}>
              <path d={bodyPath} />
            </clipPath>
          </defs>

          {/* Soft ambient rim glow behind tube when actively pressed */}
          {isSqueezing && (
            <ellipse
              cx="36"
              cy="70"
              rx="28"
              ry="42"
              fill={pigment.hex}
              opacity="0.16"
            />
          )}

          {/* Main crimped aluminum body */}
          <path d={bodyPath} fill={`url(#${gradId})`} stroke="rgba(40,42,46,0.32)" strokeWidth="0.8" />

          {/* Clipped interior details: printed paper label, pigment band, folds & creases */}
          <g clipPath={`url(#${clipId})`}>
            {/* Top shoulder metal transition under crimp */}
            <rect x="6" y={11 + topDrop} width="60" height="7" fill="rgba(40,42,46,0.22)" />

            {/* Subtle pigment-tinted aluminum cap ring at base of label */}
            <rect
              x="8"
              y={24 + topDrop * 0.68}
              width="56"
              height={76 - topDrop * 0.48}
              fill="#f3f1eb"
            />

            {/* Primary printed pigment band */}
            <rect
              x="8"
              y={32 + topDrop * 0.6}
              width="56"
              height={46 - topDrop * 0.25}
              fill={pigment.labelBandHex}
            />

            {/* Thin studio rule lines on paper label */}
            <rect
              x="8"
              y={30.5 + topDrop * 0.6}
              width="56"
              height="1.5"
              fill="rgba(24,22,20,0.22)"
            />
            <rect
              x="8"
              y={78 + topDrop * 0.35}
              width="56"
              height="1.2"
              fill="rgba(24,22,20,0.18)"
            />

            {/* Printed manufacturer-style typography (no cartoons, pure craft studio label) */}
            <text
              x="36"
              y={29 + topDrop * 0.63}
              textAnchor="middle"
              fontSize="4.2"
              fontWeight="700"
              letterSpacing="0.8"
              fill="#2e2d2a"
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              ATELIER
            </text>

            <text
              x="36"
              y={53 + topDrop * 0.45}
              textAnchor="middle"
              fontSize={pigment.shortName.length > 5 ? '9.2' : '10.6'}
              fontWeight="800"
              letterSpacing="-0.2"
              fill={pigment.labelTextHex}
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              {pigment.shortName.toUpperCase()}
            </text>

            <text
              x="36"
              y={63.5 + topDrop * 0.42}
              textAnchor="middle"
              fontSize="4.6"
              fontWeight="600"
              letterSpacing="0.5"
              opacity={isLightPigment ? 0.72 : 0.82}
              fill={pigment.labelTextHex}
              fontFamily="IBM Plex Mono, monospace"
            >
              {pigment.code}
            </text>

            <text
              x="36"
              y={72.5 + topDrop * 0.38}
              textAnchor="middle"
              fontSize="3.6"
              fontWeight="500"
              opacity={isLightPigment ? 0.62 : 0.72}
              fill={pigment.labelTextHex}
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              EXTRA-FINE OIL
            </text>

            <text
              x="36"
              y={87 + topDrop * 0.25}
              textAnchor="middle"
              fontSize="4.1"
              fontWeight="600"
              fill="#464542"
              fontFamily="IBM Plex Mono, monospace"
            >
              {pigment.capacityMl} mL
            </text>

            {/* Cylindrical lighting overlay over label */}
            <rect x="0" y="0" width="72" height="118" fill={`url(#${labelGradId})`} />

            {/* Glossy vertical specular highlight bar */}
            <path
              d={`M ${21 + pinch * 0.3} ${15 + topDrop} L ${28 + pinch * 0.25} ${15 + topDrop} L ${27 + pinch * 0.15} 102 L ${22 + pinch * 0.15} 102 Z`}
              fill={`url(#${sheenId})`}
              style={{ mixBlendMode: 'soft-light' }}
            />

            {/* Realistic metallic compression crinkle/fold shadows */}
            <g opacity={creaseOpacity}>
              <path
                d={`M 10 ${foldY1} Q 25 ${foldY1 + 5 + pressAmount * 3}, 36 ${foldY1 - 2} T 62 ${foldY1 + 4}`}
                fill="none"
                stroke="rgba(18,19,22,0.42)"
                strokeWidth={1.6 + squeeze * 1.4}
                strokeLinecap="round"
              />
              <path
                d={`M 10 ${foldY1 + 2} Q 25 ${foldY1 + 7 + pressAmount * 3}, 36 ${foldY1} T 62 ${foldY1 + 6}`}
                fill="none"
                stroke="rgba(255,255,255,0.45)"
                strokeWidth={0.9 + squeeze * 0.7}
                strokeLinecap="round"
              />
              <path
                d={`M 13 ${foldY2} Q 34 ${foldY2 - 6 - pressAmount * 4}, 59 ${foldY2 + 3}`}
                fill="none"
                stroke="rgba(18,19,22,0.46)"
                strokeWidth={1.8 + squeeze * 1.8}
                strokeLinecap="round"
              />
              <path
                d={`M 14 ${foldY2 + 2.4} Q 34 ${foldY2 - 3.6 - pressAmount * 4}, 58 ${foldY2 + 5.2}`}
                fill="none"
                stroke="rgba(255,255,255,0.48)"
                strokeWidth={1 + squeeze * 0.6}
                strokeLinecap="round"
              />
              <path
                d={`M 16 ${foldY3} Q 36 ${foldY3 + 4}, 56 ${foldY3 - 2}`}
                fill="none"
                stroke="rgba(18,19,22,0.3)"
                strokeWidth={1.1 + squeeze * 1}
                strokeLinecap="round"
              />
              {/* Finger pinch dimple shadow during active squeeze */}
              {isSqueezing && (
                <>
                  <ellipse
                    cx="20"
                    cy={56 + topDrop * 0.35}
                    rx={6 + pressAmount * 3}
                    ry={14 + pressAmount * 4}
                    fill="rgba(0,0,0,0.22)"
                  />
                  <ellipse
                    cx="52"
                    cy={56 + topDrop * 0.35}
                    rx={6 + pressAmount * 3}
                    ry={14 + pressAmount * 4}
                    fill="rgba(0,0,0,0.24)"
                  />
                </>
              )}
            </g>

            {/* Conical shoulder bottom darkening */}
            <path
              d="M 15 96 Q 36 105, 57 96 L 56 115 L 16 115 Z"
              fill={`url(#tube-shoulder-shade-${pigment.id})`}
              opacity="0.35"
            />
          </g>

          {/* Crimped serrated metal seal at top */}
          <g transform={`translate(0, ${topDrop})`}>
            <rect
              x="7"
              y="4"
              width="58"
              height="9"
              rx="1.2"
              fill={`url(#${crimpGradId})`}
              stroke="rgba(35,38,42,0.45)"
              strokeWidth="0.7"
            />
            {Array.from({ length: 18 }).map((_, i) => (
              <line
                key={i}
                x1={9.8 + i * 3.1}
                y1="4.7"
                x2={9.8 + i * 3.1}
                y2="12.3"
                stroke={i % 2 === 0 ? 'rgba(30,32,36,0.32)' : 'rgba(255,255,255,0.42)'}
                strokeWidth="0.9"
              />
            ))}
            {/* Fold line */}
            <line x1="7.5" y1="8.5" x2="64.5" y2="8.5" stroke="rgba(25,27,30,0.22)" strokeWidth="0.7" />
          </g>

          {/* Metallic conical shoulder collar */}
          <path
            d="M 21 108 Q 36 113, 51 108 L 44.5 116 L 27.5 116 Z"
            fill={`url(#${neckGradId})`}
            stroke="rgba(40,42,46,0.35)"
            strokeWidth="0.65"
          />

          {/* Threaded neck ridges */}
          <rect
            x="29.5"
            y="115.5"
            width="13"
            height="10.5"
            rx="1"
            fill={`url(#${neckGradId})`}
            stroke="rgba(30,32,36,0.38)"
            strokeWidth="0.6"
          />
          <line x1="29.2" y1="118.2" x2="42.8" y2="117.3" stroke="rgba(20,22,26,0.48)" strokeWidth="1" />
          <line x1="29.2" y1="121.1" x2="42.8" y2="120.2" stroke="rgba(20,22,26,0.48)" strokeWidth="1" />
          <line x1="29.2" y1="123.9" x2="42.8" y2="123.0" stroke="rgba(20,22,26,0.48)" strokeWidth="1" />
          <line x1="29.2" y1="117.3" x2="42.8" y2="116.4" stroke="rgba(255,255,255,0.52)" strokeWidth="0.6" />
          <line x1="29.2" y1="120.2" x2="42.8" y2="119.3" stroke="rgba(255,255,255,0.52)" strokeWidth="0.6" />

          {/* Tapered dispensing nozzle tip */}
          <path
            d="M 31 126 L 41 126 L 39.2 134.5 Q 36 136, 32.8 134.5 Z"
            fill={`url(#${neckGradId})`}
            stroke="rgba(30,32,36,0.42)"
            strokeWidth="0.65"
          />
          <ellipse cx="36" cy="134.5" rx="3.2" ry="1.15" fill="#25272b" />

          {/* Glistening bead of paint peeking from the nozzle orifice */}
          <ellipse
            cx="36"
            cy={isSqueezing ? 136.5 : 135.2}
            rx={isSqueezing ? 3.9 : 2.7}
            ry={isSqueezing ? 2.8 : 1.5}
            fill={pigment.hex}
          />
          <ellipse
            cx={34.9}
            cy={isSqueezing ? 135.6 : 134.8}
            rx={isSqueezing ? 1.3 : 0.9}
            ry="0.65"
            fill="rgba(255,255,255,0.72)"
          />
        </svg>

        {/* Invisible exact nozzle-tip anchor for stream emission coordinates */}
        <div
          ref={(el) => nozzleRef(pigment.id, el)}
          className="absolute left-1/2 -translate-x-1/2 w-1 h-1 pointer-events-none"
          style={{ bottom: '2%' }}
        />
      </div>

      {/* Clean studio tabular ml readout directly underneath the nozzle */}
      <div
        className="mt-1 px-1.5 py-0.5 rounded-md bg-white/75 backdrop-blur-xs border border-neutral-900/10 text-[11px] font-mono font-medium tabular-nums text-neutral-900 leading-none shadow-xs"
        style={{
          transform: `rotate(${-tiltDeg}deg)`, // keep text horizontal for easy scanning!
        }}
      >
        {usedMl.toFixed(1)}<span className="text-[9px] text-neutral-500 ml-0.5">ml</span>
      </div>
    </div>
  );
};
