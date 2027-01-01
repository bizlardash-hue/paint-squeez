import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { RotateCw, Square } from 'lucide-react';
import {
  EMPTY_RECIPE,
  PIGMENTS,
  PIGMENT_ORDER,
  PigmentId,
  PigmentRecipe,
  RGB,
  getTotalVolume,
  mixPigments,
  mixPigmentsFastRGB,
} from '../lib/pigmentMath';
import { studioAudio } from '../lib/audioEngine';
import { PaintTube } from './PaintTube';

const GRID = 148;
const GRID_SQ = GRID * GRID;
const CHANNELS = 6; // r, y, b, w, k, thickness
const HALF = GRID / 2;
const BOWL_MASK_RADIUS = GRID * 0.485;

// Slight arc angles & vertical lifts mimicking the iconic fan layout above the bowl
const TUBE_ARC: Record<PigmentId, { tilt: number; liftPx: number; landX: number; landY: number }> = {
  red:    { tilt: -11, liftPx: 14, landX: 0.28, landY: 0.47 },
  yellow: { tilt: -5.5, liftPx: 5,  landX: 0.39, landY: 0.44 },
  blue:   { tilt: 0,    liftPx: 0,  landX: 0.50, landY: 0.48 },
  white:  { tilt: 5.5,  liftPx: 5,  landX: 0.61, landY: 0.44 },
  black:  { tilt: 11,   liftPx: 14, landX: 0.72, landY: 0.47 },
};

const PIGMENT_INDEX: Record<PigmentId, number> = {
  red: 0,
  yellow: 1,
  blue: 2,
  white: 3,
  black: 4,
};

interface StreamParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
  pigment: PigmentId;
}

interface ActiveStream {
  pigment: PigmentId;
  nodes: StreamParticle[];
  active: boolean;
  stretchTimer: number;
  targetNormX: number;
  targetNormY: number;
  emitCarry: number;
  colorHex: string;
}

interface SplashRipple {
  gx: number; // grid coords 0..GRID
  gy: number;
  radius: number;
  maxRadius: number;
  alpha: number;
}

export interface MixingWorkbenchHandle {
  clearBowl: () => void;
  setMixInstant: (recipe: PigmentRecipe, swirl?: boolean) => void;
  getUniformity: () => number;
}

interface MixingWorkbenchProps {
  recipe: PigmentRecipe;
  onAddPigment: (pigment: PigmentId, ml: number) => void;
  onSqueezeCommit: (beforeRecipe: PigmentRecipe) => void;
  onMixStateChange: (mixedRgb: RGB, uniformity: number) => void;
  disabled?: boolean;
  showHintTip?: boolean;
}

export const MixingWorkbench = forwardRef<MixingWorkbenchHandle, MixingWorkbenchProps>(
  function MixingWorkbench(
    { recipe, onAddPigment, onSqueezeCommit, onMixStateChange, disabled = false, showHintTip = true },
    ref
  ) {
    const stageRef = useRef<HTMLDivElement | null>(null);
    const streamCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const bowlBoxRef = useRef<HTMLDivElement | null>(null);
    const paintCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const nozzleEls = useRef<Record<PigmentId, HTMLDivElement | null>>({
      red: null,
      yellow: null,
      blue: null,
      white: null,
      black: null,
    });

    // React UI state for visual compression & active controls
    const [activeTube, setActiveTube] = useState<PigmentId | null>(null);
    const [pressAmounts, setPressAmounts] = useState<Record<PigmentId, number>>({
      red: 0,
      yellow: 0,
      blue: 0,
      white: 0,
      black: 0,
    });
    const [isAutoStirring, setIsAutoStirring] = useState(false);
    const [isDraggingSpatula, setIsDraggingSpatula] = useState(false);
    const [uniformityUI, setUniformityUI] = useState(1);
    const [hasInteracted, setHasInteracted] = useState(false);

    // Simulation buffers (refs so 60 FPS loop never causes React re-renders)
    const gridRef = useRef<Float32Array>(new Float32Array(GRID_SQ * CHANNELS));
    const scratchGridRef = useRef<Float32Array>(new Float32Array(GRID_SQ * CHANNELS));
    const imageDataRef = useRef<ImageData | null>(null);
    const gridDirtyRef = useRef(true);
    const slumpFramesRef = useRef(0);

    // Recipe shadow ref for synchronous access inside RAF
    const recipeRef = useRef<PigmentRecipe>({ ...recipe });
    useEffect(() => {
      recipeRef.current = { ...recipe };
    }, [recipe]);

    // Active squeeze tracking
    const squeezeStateRef = useRef<{
      id: PigmentId | null;
      pointerId: number | null;
      startTime: number;
      lastFrameTime: number;
      pressAmount: number;
      pendingMl: number;
      beforeRecipe: PigmentRecipe;
      lastDropSoundTime: number;
    }>({
      id: null,
      pointerId: null,
      startTime: 0,
      lastFrameTime: 0,
      pressAmount: 0,
      pendingMl: 0,
      beforeRecipe: { ...EMPTY_RECIPE },
      lastDropSoundTime: 0,
    });

    // Falling viscous paint streams
    const streamsRef = useRef<ActiveStream[]>([]);
    const ripplesRef = useRef<SplashRipple[]>([]);

    // Spatula pose (normalized inside bowl inner ellipse: center = 0.5, 0.5)
    const spatulaRef = useRef({
      x: 0.72,
      y: 0.36,
      targetX: 0.72,
      targetY: 0.36,
      vx: 0,
      vy: 0,
      angle: -0.58,
      inBowl: false,
      pointerId: null as number | null,
      lastPx: 0.72,
      lastPy: 0.36,
      autoStirActive: false,
      autoStirPhase: 0,
      autoStirElapsed: 0,
      speedSmoothed: 0,
    });

    // DOM element ref for zero-lag spatula transform updates
    const spatulaElRef = useRef<HTMLDivElement | null>(null);

    const updateUniformityAndNotify = useCallback(() => {
      const grid = gridRef.current;
      let count = 0;
      let sumR = 0, sumY = 0, sumB = 0, sumW = 0, sumK = 0;

      // Sample every 2nd cell inside bowl for fast accurate uniformity calculation
      for (let gy = 4; gy < GRID - 4; gy += 2) {
        const dy = gy - HALF;
        for (let gx = 4; gx < GRID - 4; gx += 2) {
          const dx = gx - HALF;
          if (dx * dx + dy * dy > BOWL_MASK_RADIUS * BOWL_MASK_RADIUS) continue;
          const idx = (gy * GRID + gx) * CHANNELS;
          const thick = grid[idx + 5];
          if (thick < 0.08) continue;
          const tot = grid[idx] + grid[idx + 1] + grid[idx + 2] + grid[idx + 3] + grid[idx + 4];
          if (tot < 1e-4) continue;
          const inv = 1 / tot;
          sumR += grid[idx] * inv;
          sumY += grid[idx + 1] * inv;
          sumB += grid[idx + 2] * inv;
          sumW += grid[idx + 3] * inv;
          sumK += grid[idx + 4] * inv;
          count++;
        }
      }

      if (count < 6) {
        setUniformityUI(1);
        onMixStateChange(mixPigments(recipeRef.current), 1);
        return;
      }

      const mR = sumR / count;
      const mY = sumY / count;
      const mB = sumB / count;
      const mW = sumW / count;
      const mK = sumK / count;

      let variance = 0;
      for (let gy = 4; gy < GRID - 4; gy += 2) {
        const dy = gy - HALF;
        for (let gx = 4; gx < GRID - 4; gx += 2) {
          const dx = gx - HALF;
          if (dx * dx + dy * dy > BOWL_MASK_RADIUS * BOWL_MASK_RADIUS) continue;
          const idx = (gy * GRID + gx) * CHANNELS;
          const thick = grid[idx + 5];
          if (thick < 0.08) continue;
          const tot = grid[idx] + grid[idx + 1] + grid[idx + 2] + grid[idx + 3] + grid[idx + 4];
          if (tot < 1e-4) continue;
          const inv = 1 / tot;
          const dr = grid[idx] * inv - mR;
          const dyv = grid[idx + 1] * inv - mY;
          const db = grid[idx + 2] * inv - mB;
          const dw = grid[idx + 3] * inv - mW;
          const dk = grid[idx + 4] * inv - mK;
          variance += dr * dr + dyv * dyv + db * db + dw * dw + dk * dk;
        }
      }

      const std = Math.sqrt(variance / count);
      // std ~ 0 -> 1.0 (perfectly smooth), std >= 0.42 -> ~0.0 (unmixed separate blobs)
      const uniformity = Math.max(0, Math.min(1, 1 - std / 0.42));
      setUniformityUI(uniformity);
      onMixStateChange(mixPigments(recipeRef.current), uniformity);
    }, [onMixStateChange]);

    // Deposit a realistic raised wet paint blob into the pigment grid
    const depositBlob = useCallback(
      (normX: number, normY: number, pigment: PigmentId, radiusPx: number, amount: number) => {
        const grid = gridRef.current;
        const gx0 = Math.round(normX * GRID);
        const gy0 = Math.round(normY * GRID);
        const rad = Math.max(3, radiusPx);
        const radSq = rad * rad;
        const pIdx = PIGMENT_INDEX[pigment];

        const minY = Math.max(1, Math.floor(gy0 - rad - 2));
        const maxY = Math.min(GRID - 2, Math.ceil(gy0 + rad + 2));
        const minX = Math.max(1, Math.floor(gx0 - rad - 2));
        const maxX = Math.min(GRID - 2, Math.ceil(gx0 + rad + 2));

        for (let gy = minY; gy <= maxY; gy++) {
          const dyBowl = gy - HALF;
          for (let gx = minX; gx <= maxX; gx++) {
            const dxBowl = gx - HALF;
            if (dxBowl * dxBowl + dyBowl * dyBowl > BOWL_MASK_RADIUS * BOWL_MASK_RADIUS) continue;

            const dx = gx - gx0;
            const dy = gy - gy0;
            const d2 = dx * dx + dy * dy;
            if (d2 > radSq * 1.15) continue;

            const t = Math.max(0, 1 - d2 / (radSq * 1.12));
            // Smooth plump dome profile (thick center, steep wet bevel edge!)
            const dome = Math.pow(t, 0.58);
            const idx = (gy * GRID + gx) * CHANNELS;

            // New paint sits thickly ON TOP of previous paint rather than instantly replacing everything
            const deposit = amount * dome;
            const oldThick = grid[idx + 5];
            const blendPush = Math.min(0.88, dome * 0.72 + (oldThick < 0.15 ? 0.35 : 0));

            if (oldThick > 0.001) {
              const keep = 1 - blendPush * 0.72;
              grid[idx] *= keep;
              grid[idx + 1] *= keep;
              grid[idx + 2] *= keep;
              grid[idx + 3] *= keep;
              grid[idx + 4] *= keep;
            }
            grid[idx + pIdx] += deposit;
            grid[idx + 5] = Math.min(2.6, oldThick * 0.85 + dome * (0.48 + amount * 0.18));
          }
        }

        ripplesRef.current.push({
          gx: gx0,
          gy: gy0,
          radius: rad * 0.65,
          maxRadius: rad * 1.75,
          alpha: 0.48,
        });

        gridDirtyRef.current = true;
        slumpFramesRef.current = Math.max(slumpFramesRef.current, 18);
      },
      []
    );

    // Apply viscous spatula advection, vorticity swirl, local Kubelka-Munk smear, and ridge carving
    const applySpatulaStir = useCallback(
      (fromX: number, fromY: number, toX: number, toY: number, strength = 1) => {
        const dxN = toX - fromX;
        const dyN = toY - fromY;
        const distN = Math.hypot(dxN, dyN);
        if (distN < 0.0015) return;

        const steps = Math.min(8, Math.max(1, Math.ceil(distN / 0.016)));
        const grid = gridRef.current;
        const scratch = scratchGridRef.current;
        const brushRad = 18.5; // wide realistic palette knife blade sweep
        const brushRadSq = brushRad * brushRad;
        const stepDx = (dxN * GRID) / steps;
        const stepDy = (dyN * GRID) / steps;

        for (let s = 0; s < steps; s++) {
          const cx = (fromX + (dxN * (s + 1)) / steps) * GRID;
          const cy = (fromY + (dyN * (s + 1)) / steps) * GRID;

          const minY = Math.max(2, Math.floor(cy - brushRad - 3));
          const maxY = Math.min(GRID - 3, Math.ceil(cy + brushRad + 3));
          const minX = Math.max(2, Math.floor(cx - brushRad - 3));
          const maxX = Math.min(GRID - 3, Math.ceil(cx + brushRad + 3));

          // Copy local patch into scratch for safe back-trace advection
          for (let gy = minY - 2; gy <= maxY + 2; gy++) {
            if (gy < 0 || gy >= GRID) continue;
            const rowStart = (gy * GRID + Math.max(0, minX - 2)) * CHANNELS;
            const rowEnd = (gy * GRID + Math.min(GRID - 1, maxX + 2) + 1) * CHANNELS;
            scratch.set(grid.subarray(rowStart, rowEnd), rowStart);
          }

          for (let gy = minY; gy <= maxY; gy++) {
            const dyB = gy - HALF;
            for (let gx = minX; gx <= maxX; gx++) {
              const dxB = gx - HALF;
              if (dxB * dxB + dyB * dyB > BOWL_MASK_RADIUS * BOWL_MASK_RADIUS) continue;

              const ox = gx - cx;
              const oy = gy - cy;
              const d2 = ox * ox + oy * oy;
              if (d2 > brushRadSq) continue;

              const normD = Math.sqrt(d2) / brushRad;
              const w = (1 - normD * normD) * strength;
              const advScale = Math.min(1.65, Math.hypot(stepDx, stepDy) * 0.62);

              // Directional drag + subtle rotational eddy curl around spatula edges
              const curlX = -oy * 0.08 * advScale;
              const curlY = ox * 0.08 * advScale;
              const sx = Math.max(1, Math.min(GRID - 2, gx - (stepDx * 0.85 + curlX) * w));
              const sy = Math.max(1, Math.min(GRID - 2, gy - (stepDy * 0.85 + curlY) * w));

              // Bilinear sample from scratch grid
              const x0 = Math.floor(sx);
              const y0 = Math.floor(sy);
              const fx = sx - x0;
              const fy = sy - y0;

              const i00 = (y0 * GRID + x0) * CHANNELS;
              const i10 = i00 + CHANNELS;
              const i01 = i00 + GRID * CHANNELS;
              const i11 = i01 + CHANNELS;

              const w00 = (1 - fx) * (1 - fy);
              const w10 = fx * (1 - fy);
              const w01 = (1 - fx) * fy;
              const w11 = fx * fy;

              const outIdx = (gy * GRID + gx) * CHANNELS;

              // Small viscous shear blending so streaks merge gradually into uniform color!
              const shearMix = 0.14 * w;
              const curW = 1 - shearMix;

              // Gently spread paint horizontally across the bowl floor when stirring
              let anyThick = 0;
              for (let c = 0; c < 5; c++) {
                const advVal =
                  scratch[i00 + c] * w00 +
                  scratch[i10 + c] * w10 +
                  scratch[i01 + c] * w01 +
                  scratch[i11 + c] * w11;
                const nbr =
                  (scratch[outIdx - CHANNELS + c] +
                    scratch[outIdx + CHANNELS + c] +
                    scratch[outIdx - GRID * CHANNELS + c] +
                    scratch[outIdx + GRID * CHANNELS + c]) *
                  0.25;
                const next = advVal * (0.76 * curW) + scratch[outIdx + c] * (0.24 * curW) + nbr * shearMix;
                grid[outIdx + c] = next;
                anyThick += next;
              }

              // Carve realistic glistening impasto groove directly behind spatula blade & raised edges
              const advThick =
                scratch[i00 + 5] * w00 +
                scratch[i10 + 5] * w10 +
                scratch[i01 + 5] * w01 +
                scratch[i11 + 5] * w11;
              const ridgeWave = Math.sin(normD * Math.PI * 2.2) * 0.14 * w;
              const targetThick = anyThick > 0.015 ? Math.max(0.18, Math.min(2.2, advThick * 0.94 + 0.06 + ridgeWave)) : 0;
              grid[outIdx + 5] = grid[outIdx + 5] * (1 - w * 0.55) + targetThick * (w * 0.55);
            }
          }
        }

        // Global subtle viscous circulation when actively stirring so the entire bowl gradually harmonizes
        const stirEnergy = Math.min(1, distN * 18) * strength;
        if (stirEnergy > 0.08) {
          let totR = 0, totY = 0, totB = 0, totW = 0, totK = 0, cnt = 0;
          for (let gy = 8; gy < GRID - 8; gy += 6) {
            for (let gx = 8; gx < GRID - 8; gx += 6) {
              const i = (gy * GRID + gx) * CHANNELS;
              if (grid[i + 5] < 0.08) continue;
              totR += grid[i];
              totY += grid[i + 1];
              totB += grid[i + 2];
              totW += grid[i + 3];
              totK += grid[i + 4];
              cnt++;
            }
          }
          if (cnt > 4) {
            const avgR = totR / cnt;
            const avgY = totY / cnt;
            const avgB = totB / cnt;
            const avgW = totW / cnt;
            const avgK = totK / cnt;
            // Very gradual convergence toward true mix (around 6-10 swirls to become smooth!)
            const alpha = 0.0085 * stirEnergy;
            const invA = 1 - alpha;
            for (let gy = 2; gy < GRID - 2; gy++) {
              const dyB = gy - HALF;
              for (let gx = 2; gx < GRID - 2; gx++) {
                const dxB = gx - HALF;
                if (dxB * dxB + dyB * dyB > BOWL_MASK_RADIUS * BOWL_MASK_RADIUS) continue;
                const i = (gy * GRID + gx) * CHANNELS;
                if (grid[i + 5] < 0.06) continue;
                grid[i] = grid[i] * invA + avgR * alpha;
                grid[i + 1] = grid[i + 1] * invA + avgY * alpha;
                grid[i + 2] = grid[i + 2] * invA + avgB * alpha;
                grid[i + 3] = grid[i + 3] * invA + avgW * alpha;
                grid[i + 4] = grid[i + 4] * invA + avgK * alpha;
              }
            }
          }
        }

        gridDirtyRef.current = true;
      },
      []
    );

    // Subtle viscous slump/settle immediately after a new blob lands
    const applyViscousSlump = useCallback(() => {
      const grid = gridRef.current;
      const scratch = scratchGridRef.current;
      scratch.set(grid);
      for (let gy = 2; gy < GRID - 2; gy++) {
        const dyB = gy - HALF;
        for (let gx = 2; gx < GRID - 2; gx++) {
          const dxB = gx - HALF;
          if (dxB * dxB + dyB * dyB > BOWL_MASK_RADIUS * BOWL_MASK_RADIUS) continue;
          const i = (gy * GRID + gx) * CHANNELS;
          const thick = scratch[i + 5];
          const nSum =
            scratch[i - CHANNELS + 5] +
            scratch[i + CHANNELS + 5] +
            scratch[i - GRID * CHANNELS + 5] +
            scratch[i + GRID * CHANNELS + 5];
          if (thick < 0.02 && nSum < 0.08) continue;

          // Only gently soften thickness edges, preserving pigment contrast!
          const avgT = nSum * 0.25;
          grid[i + 5] = thick * 0.90 + avgT * 0.10;
          if (thick < 0.08 && avgT > 0.12) {
            for (let c = 0; c < 5; c++) {
              const avgC =
                (scratch[i - CHANNELS + c] +
                  scratch[i + CHANNELS + c] +
                  scratch[i - GRID * CHANNELS + c] +
                  scratch[i + GRID * CHANNELS + c]) *
                0.25;
              grid[i + c] = scratch[i + c] * 0.72 + avgC * 0.28;
            }
          }
        }
      }
      gridDirtyRef.current = true;
    }, []);

    // Render the Kubelka-Munk pigment field + heightfield wet specular lighting onto the bowl canvas
    const renderBowlCanvas = useCallback(() => {
      const canvas = paintCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (!imageDataRef.current) {
        imageDataRef.current = ctx.createImageData(GRID, GRID);
      }
      const img = imageDataRef.current;
      const data = img.data;
      const grid = gridRef.current;

      // Overhead left-front softbox light vector (normalized)
      const lx = -0.45;
      const ly = -0.58;
      const lz = 0.68;
      // Half-vector for Blinn-Phong glossy wet acrylic/oil sheen
      const hx = -0.26;
      const hy = -0.34;
      const hz = 0.90;

      for (let gy = 0; gy < GRID; gy++) {
        const dyB = gy - HALF;
        for (let gx = 0; gx < GRID; gx++) {
          const dxB = gx - HALF;
          const pOff = (gy * GRID + gx) * 4;
          const rNormSq = (dxB * dxB + dyB * dyB) / (BOWL_MASK_RADIUS * BOWL_MASK_RADIUS);

          if (rNormSq > 1.0) {
            data[pOff + 3] = 0;
            continue;
          }

          const idx = (gy * GRID + gx) * CHANNELS;
          const thick = grid[idx + 5];

          if (thick < 0.04) {
            data[pOff + 3] = 0;
            continue;
          }

          // True 9-band Kubelka-Munk subtractive RGB for this exact pixel!
          mixPigmentsFastRGB(
            grid[idx],
            grid[idx + 1],
            grid[idx + 2],
            grid[idx + 3],
            grid[idx + 4],
            data,
            pOff
          );

          // Normal vector from neighboring thickness heightfield gradients
          const tL = gx > 0 ? grid[idx - CHANNELS + 5] : thick;
          const tR = gx < GRID - 1 ? grid[idx + CHANNELS + 5] : thick;
          const tU = gy > 0 ? grid[idx - GRID * CHANNELS + 5] : thick;
          const tD = gy < GRID - 1 ? grid[idx + GRID * CHANNELS + 5] : thick;

          const nx = (tL - tR) * 2.15;
          const ny = (tU - tD) * 2.15;
          const nz = 1.0;
          const nLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
          const nnx = nx * nLen;
          const nny = ny * nLen;
          const nnz = nz * nLen;

          const diff = Math.max(0.68, nnx * lx + nny * ly + nnz * lz + 0.34);
          const ndoth = Math.max(0, nnx * hx + nny * hy + nnz * hz);
          const spec = Math.pow(ndoth, 34) * 0.62;

          // Subtle wet thickness bevel shadow right where paint meets ceramic
          const edgeShadow = thick < 0.28 ? 0.80 + (thick / 0.28) * 0.20 : 1.0;
          // Recessed inner bowl wall occlusion shading around outer rim
          const bowlAO = 1.0 - Math.pow(rNormSq, 2.2) * 0.16;
          // Glossy wet dome highlight
          const shade = diff * edgeShadow * bowlAO;

          let rOut = data[pOff] * shade + spec * 255;
          let gOut = data[pOff + 1] * shade + spec * 255;
          let bOut = data[pOff + 2] * shade + spec * 252;

          // Soft smooth alpha edge so blobs sit naturally on glazed porcelain
          const alpha = Math.min(1, (thick - 0.04) / 0.18);
          const rimFeather = rNormSq > 0.94 ? (1 - rNormSq) / 0.06 : 1;

          data[pOff] = Math.max(0, Math.min(255, rOut));
          data[pOff + 1] = Math.max(0, Math.min(255, gOut));
          data[pOff + 2] = Math.max(0, Math.min(255, bOut));
          data[pOff + 3] = Math.round(alpha * rimFeather * 255);
        }
      }

      ctx.putImageData(img, 0, 0);

      // Subtle glossy ripple rings where droplets landed
      if (ripplesRef.current.length > 0) {
        ctx.save();
        for (const r of ripplesRef.current) {
          ctx.beginPath();
          ctx.arc(r.gx, r.gy, r.radius, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(255,255,255,${r.alpha.toFixed(3)})`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();
      }
    }, []);

    // Render falling viscous paint streams on the full-workbench overlay canvas
    const renderStreams = useCallback(() => {
      const canvas = streamCanvasRef.current;
      const stage = stageRef.current;
      if (!canvas || !stage) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = stage.clientWidth;
      const h = stage.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      for (const stream of streamsRef.current) {
        const nodes = stream.nodes;
        if (nodes.length === 0) continue;

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Soft cast shadow behind thick hanging paint ribbon
        if (nodes.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(nodes[0].x + 3, nodes[0].y + 4);
          for (let i = 1; i < nodes.length; i++) {
            const prev = nodes[i - 1];
            const cur = nodes[i];
            ctx.quadraticCurveTo(prev.x + 3, prev.y + 4, (prev.x + cur.x) * 0.5 + 3, (prev.y + cur.y) * 0.5 + 4);
          }
          const last = nodes[nodes.length - 1];
          ctx.lineTo(last.x + 3, last.y + 4);
          ctx.strokeStyle = 'rgba(20, 18, 16, 0.16)';
          ctx.lineWidth = nodes[0].radius * 2.05;
          ctx.stroke();

          // Dark pigment edge contour for volumetric roundness
          for (let i = 0; i < nodes.length - 1; i++) {
            const a = nodes[i];
            const b = nodes[i + 1];
            const thick = (a.radius + b.radius);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = 'rgba(0,0,0,0.22)';
            ctx.lineWidth = thick + 1.4;
            ctx.stroke();
          }

          // Rich primary pigment body
          for (let i = 0; i < nodes.length - 1; i++) {
            const a = nodes[i];
            const b = nodes[i + 1];
            const thick = a.radius + b.radius;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = stream.colorHex;
            ctx.lineWidth = thick;
            ctx.stroke();
          }

          // Continuous glossy wet specular highlight ribbon along the left ridge!
          for (let i = 0; i < nodes.length - 1; i++) {
            const a = nodes[i];
            const b = nodes[i + 1];
            const offA = a.radius * 0.34;
            const offB = b.radius * 0.34;
            ctx.beginPath();
            ctx.moveTo(a.x - offA, a.y);
            ctx.lineTo(b.x - offB, b.y);
            ctx.strokeStyle = 'rgba(255,255,255,0.62)';
            ctx.lineWidth = Math.max(1.2, (a.radius + b.radius) * 0.28);
            ctx.stroke();
          }
        }

        // Rounded glistening tip droplet at bottom of stream
        const tip = nodes[nodes.length - 1];
        ctx.beginPath();
        ctx.ellipse(tip.x, tip.y, tip.radius * 1.15, tip.radius * 1.25, 0, 0, Math.PI * 2);
        ctx.fillStyle = stream.colorHex;
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.16)';
        ctx.lineWidth = 0.8;
        ctx.stroke();

        // Crisp specular dot on the falling bulb
        ctx.beginPath();
        ctx.ellipse(
          tip.x - tip.radius * 0.35,
          tip.y - tip.radius * 0.35,
          Math.max(1.1, tip.radius * 0.38),
          Math.max(1.5, tip.radius * 0.48),
          -0.35,
          0,
          Math.PI * 2
        );
        ctx.fillStyle = 'rgba(255,255,255,0.78)';
        ctx.fill();
        ctx.restore();
      }
    }, []);

    // Convert a nozzle tip's DOM center to stage-local coordinates
    const getNozzleStagePos = useCallback((id: PigmentId): { x: number; y: number } => {
      const stage = stageRef.current;
      const el = nozzleEls.current[id];
      if (!stage || !el) return { x: 0, y: 0 };
      const sr = stage.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      return {
        x: er.left + er.width / 2 - sr.left,
        y: er.top + er.height / 2 - sr.top,
      };
    }, []);

    // Convert bowl inner ellipse bounding box to stage-local coordinates
    const getBowlTargetStagePos = useCallback((normX: number, normY: number): { x: number; y: number } => {
      const stage = stageRef.current;
      const bowl = bowlBoxRef.current;
      if (!stage || !bowl) return { x: 180, y: 260 };
      const sr = stage.getBoundingClientRect();
      const br = bowl.getBoundingClientRect();
      return {
        x: br.left + br.width * normX - sr.left,
        y: br.top + br.height * normY - sr.top,
      };
    }, []);

    // Expose imperative controls for Undo / Clear / Reset / Load Recipe
    useImperativeHandle(
      ref,
      () => ({
        clearBowl() {
          gridRef.current.fill(0);
          streamsRef.current = [];
          ripplesRef.current = [];
          spatulaRef.current.autoStirActive = false;
          setIsAutoStirring(false);
          gridDirtyRef.current = true;
          renderBowlCanvas();
          renderStreams();
          setUniformityUI(1);
          onMixStateChange(mixPigments(EMPTY_RECIPE), 1);
        },
        setMixInstant(newRecipe: PigmentRecipe, swirl = false) {
          const grid = gridRef.current;
          grid.fill(0);
          const total = getTotalVolume(newRecipe);
          if (total <= 0.001) {
            gridDirtyRef.current = true;
            renderBowlCanvas();
            setUniformityUI(1);
            onMixStateChange(mixPigments(EMPTY_RECIPE), 1);
            return;
          }

          if (!swirl) {
            // Fill smoothly as a freshly mixed glossy pool proportional to volume
            const poolScale = Math.min(1, 0.45 + total * 0.055);
            const rMax = BOWL_MASK_RADIUS * poolScale;
            for (let gy = 0; gy < GRID; gy++) {
              const dy = gy - HALF;
              for (let gx = 0; gx < GRID; gx++) {
                const dx = gx - HALF;
                const d = Math.sqrt(dx * dx + dy * dy);
                if (d > rMax) continue;
                const i = (gy * GRID + gx) * CHANNELS;
                const rim = Math.min(1, (rMax - d) / 6);
                grid[i] = newRecipe.red * 0.14;
                grid[i + 1] = newRecipe.yellow * 0.14;
                grid[i + 2] = newRecipe.blue * 0.14;
                grid[i + 3] = newRecipe.white * 0.14;
                grid[i + 4] = newRecipe.black * 0.14;
                // Gentle swirling sheen ridges so reloaded paint still looks thick & wet!
                const swirlWave = Math.sin(d * 0.35 + Math.atan2(dy, dx) * 2) * 0.09;
                grid[i + 5] = (0.75 + swirlWave) * rim;
              }
            }
          } else {
            // Deposit distinct pigment blobs (for Reload or undo demo)
            PIGMENT_ORDER.forEach((id) => {
              const amt = newRecipe[id];
              if (amt > 0.01) {
                const arc = TUBE_ARC[id];
                depositBlob(arc.landX, arc.landY, id, Math.min(26, 12 + amt * 2.2), amt * 0.25);
              }
            });
          }

          gridDirtyRef.current = true;
          renderBowlCanvas();
          updateUniformityAndNotify();
        },
        getUniformity() {
          return uniformityUI;
        },
      }),
      [depositBlob, onMixStateChange, renderBowlCanvas, renderStreams, uniformityUI, updateUniformityAndNotify]
    );

    // Tube squeeze start/end handlers
    const handleSqueezeStart = useCallback(
      (id: PigmentId, pointerId: number) => {
        if (disabled) return;
        studioAudio.unlock();
        setHasInteracted(true);
        // Stop auto-stir if user starts squeezing a new color
        if (spatulaRef.current.autoStirActive) {
          spatulaRef.current.autoStirActive = false;
          setIsAutoStirring(false);
        }

        const now = performance.now();
        squeezeStateRef.current = {
          id,
          pointerId,
          startTime: now,
          lastFrameTime: now,
          pressAmount: 0.28,
          pendingMl: 0,
          beforeRecipe: { ...recipeRef.current },
          lastDropSoundTime: 0,
        };
        setActiveTube(id);
        setPressAmounts((prev) => ({ ...prev, [id]: 0.28 }));

        // Spawn an immediate thick viscous ribbon anchored to the nozzle tip!
        const origin = getNozzleStagePos(id);
        const arc = TUBE_ARC[id];
        const jitterX = (Math.random() - 0.5) * 0.14;
        const jitterY = (Math.random() - 0.5) * 0.14;
        const targetNormX = Math.max(0.24, Math.min(0.76, arc.landX + jitterX));
        const targetNormY = Math.max(0.24, Math.min(0.74, arc.landY + jitterY));

        streamsRef.current.push({
          pigment: id,
          nodes: [
            { x: origin.x, y: origin.y, vx: 0, vy: 85, radius: 4.5, age: 0, pigment: id },
            { x: origin.x, y: origin.y + 8, vx: 0, vy: 115, radius: 5.2, age: 0, pigment: id },
          ],
          active: true,
          stretchTimer: 0,
          targetNormX,
          targetNormY,
          emitCarry: 0,
          colorHex: PIGMENTS[id].hex,
        });

        // Give an instant crisp minimum tap dispense so quick taps always release a visible blob!
        const tapMl = 0.22;
        recipeRef.current = {
          ...recipeRef.current,
          [id]: recipeRef.current[id] + tapMl,
        };
        onAddPigment(id, tapMl);
        studioAudio.updateSqueeze(true, 0.35);
      },
      [disabled, getNozzleStagePos, onAddPigment]
    );

    const handleSqueezeEnd = useCallback(
      (id: PigmentId, pointerId: number) => {
        const sq = squeezeStateRef.current;
        if (sq.id !== id) return;
        if (pointerId !== -1 && sq.pointerId !== null && sq.pointerId !== pointerId) return;

        // Release active stream so it stretches, breaks at the nozzle, and falls into the bowl!
        for (const stream of streamsRef.current) {
          if (stream.active && stream.pigment === id) {
            stream.active = false;
            stream.stretchTimer = 0.01;
          }
        }

        // Commit undo snapshot
        onSqueezeCommit(sq.beforeRecipe);

        squeezeStateRef.current.id = null;
        squeezeStateRef.current.pointerId = null;
        squeezeStateRef.current.pressAmount = 0;
        setActiveTube(null);
        setPressAmounts((prev) => ({ ...prev, [id]: 0 }));
        studioAudio.updateSqueeze(false, 0);
      },
      [onSqueezeCommit]
    );

    // Interactive draggable spatula inside bowl
    const pointerToBowlNorm = useCallback((clientX: number, clientY: number) => {
      const bowl = bowlBoxRef.current;
      if (!bowl) return { x: 0.5, y: 0.5, inside: false };
      const br = bowl.getBoundingClientRect();
      const x = (clientX - br.left) / br.width;
      const y = (clientY - br.top) / br.height;
      const dx = (x - 0.5) / 0.49;
      const dy = (y - 0.5) / 0.49;
      const dist = Math.hypot(dx, dy);
      if (dist <= 1) {
        return { x, y, inside: true };
      }
      return {
        x: 0.5 + (dx / dist) * 0.45,
        y: 0.5 + (dy / dist) * 0.45,
        inside: false,
      };
    }, []);

    const handleBowlPointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (disabled) return;
        e.preventDefault();
        studioAudio.unlock();
        setHasInteracted(true);
        if (spatulaRef.current.autoStirActive) {
          spatulaRef.current.autoStirActive = false;
          setIsAutoStirring(false);
        }

        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
        const pos = pointerToBowlNorm(e.clientX, e.clientY);
        const sp = spatulaRef.current;
        sp.pointerId = e.pointerId;
        sp.inBowl = true;
        sp.x = pos.x;
        sp.y = pos.y;
        sp.targetX = pos.x;
        sp.targetY = pos.y;
        sp.lastPx = pos.x;
        sp.lastPy = pos.y;
        setIsDraggingSpatula(true);
      },
      [disabled, pointerToBowlNorm]
    );

    const handleBowlPointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const sp = spatulaRef.current;
        if (!sp.inBowl || (sp.pointerId !== null && sp.pointerId !== e.pointerId)) return;
        e.preventDefault();
        const pos = pointerToBowlNorm(e.clientX, e.clientY);
        sp.targetX = pos.x;
        sp.targetY = pos.y;
      },
      [pointerToBowlNorm]
    );

    const handleBowlPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
      const sp = spatulaRef.current;
      if (sp.pointerId !== null && sp.pointerId !== e.pointerId) return;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      sp.inBowl = false;
      sp.pointerId = null;
      sp.speedSmoothed = 0;
      setIsDraggingSpatula(false);
      studioAudio.updateStir(0);
    }, []);

    const toggleAutoStir = useCallback(() => {
      studioAudio.unlock();
      setHasInteracted(true);
      if (getTotalVolume(recipeRef.current) < 0.05) return;
      const sp = spatulaRef.current;
      if (sp.autoStirActive) {
        sp.autoStirActive = false;
        setIsAutoStirring(false);
        studioAudio.updateStir(0);
      } else {
        sp.autoStirActive = true;
        sp.autoStirElapsed = 0;
        sp.autoStirPhase = 0;
        setIsAutoStirring(true);
      }
    }, []);

    // Main 60 FPS simulation & rendering loop
    useEffect(() => {
      let rafId = 0;
      let lastTime = performance.now();
      let lastUniformityCheck = 0;

      const tick = (now: number) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        // 1. Continuous pressure squeezing via RAF
        const sq = squeezeStateRef.current;
        if (sq.id) {
          const heldSec = (now - sq.startTime) / 1000;
          // Smoothly ramp physical deformation & flow rate while finger is held down
          const targetPress = Math.min(1, 0.28 + heldSec * 0.72);
          sq.pressAmount += (targetPress - sq.pressAmount) * Math.min(1, dt * 12);

          // Continuous dispense rate ramps from 1.2 ml/s to 2.9 ml/s
          const flowRate = 1.25 + sq.pressAmount * 1.65;
          const deltaMl = flowRate * dt;
          if (heldSec > 0.09) {
            recipeRef.current = {
              ...recipeRef.current,
              [sq.id]: recipeRef.current[sq.id] + deltaMl,
            };
            onAddPigment(sq.id, deltaMl);
          }

          studioAudio.updateSqueeze(true, sq.pressAmount);
          // Throttle React tube deformation updates gently (~20Hz) while streams run full 60Hz
          if (Math.floor(now / 45) !== Math.floor((now - dt * 1000) / 45)) {
            const activeId = sq.id;
            const amt = sq.pressAmount;
            setPressAmounts((prev) => ({ ...prev, [activeId]: amt }));
          }
        }

        // 2. Simulate falling viscous paint streams with real gravity & landing blobs
        const streams = streamsRef.current;
        let streamChanged = false;
        for (let si = streams.length - 1; si >= 0; si--) {
          const st = streams[si];
          streamChanged = true;
          const origin = getNozzleStagePos(st.pigment);
          const landing = getBowlTargetStagePos(st.targetNormX, st.targetNormY);

          if (st.active) {
            st.emitCarry += dt * 42;
            const toEmit = Math.min(3, Math.floor(st.emitCarry));
            st.emitCarry -= toEmit;
            for (let e = 0; e < toEmit; e++) {
              const wobble = Math.sin(now * 0.015) * 1.1;
              st.nodes.unshift({
                x: origin.x + wobble * 0.4,
                y: origin.y,
                vx: (landing.x - origin.x) * 0.72 + wobble * 8,
                vy: 120 + (sq.pressAmount || 0.3) * 120,
                radius: 4.1 + (sq.pressAmount || 0.3) * 2.1,
                age: 0,
                pigment: st.pigment,
              });
            }
          } else {
            st.stretchTimer += dt;
          }

          // Advance nodes under gravity & arc toward the target spot in the ceramic bowl
          for (let ni = st.nodes.length - 1; ni >= 0; ni--) {
            const n = st.nodes[ni];
            n.age += dt;
            if (st.active && ni === 0) {
              n.x = origin.x;
              n.y = origin.y;
              continue;
            }
            n.vy += 680 * dt;
            const steerX = (landing.x - n.x) * 2.4;
            n.vx += steerX * dt;
            n.vx *= 0.94;
            n.x += n.vx * dt;
            n.y += n.vy * dt;
            // Neck thins slightly as it stretches downward after release
            if (!st.active) {
              n.radius = Math.max(1.8, n.radius * (1 - dt * 0.85));
            }

            // Splash/land into the bowl!
            if (n.y >= landing.y) {
              const blobAmount = st.active ? 0.14 : 0.22;
              const blobRad = st.active ? 10.5 + (sq.pressAmount || 0.25) * 4.5 : 12.5;
              const jitterGX = (Math.random() - 0.5) * 0.032;
              const jitterGY = (Math.random() - 0.5) * 0.032;
              depositBlob(st.targetNormX + jitterGX, st.targetNormY + jitterGY, st.pigment, blobRad, blobAmount);

              if (now - squeezeStateRef.current.lastDropSoundTime > 120) {
                studioAudio.playDrop(st.active ? 0.35 : 0.72);
                squeezeStateRef.current.lastDropSoundTime = now;
              }
              st.nodes.splice(ni, 1);
            }
          }

          // Remove finished streams
          if (!st.active && st.nodes.length === 0) {
            streams.splice(si, 1);
            // Force a fresh uniformity update right after the tail drops
            lastUniformityCheck = 0;
          }
        }

        // 3. Spatula movement (manual drag or Auto Stir figure-eight orbit)
        const sp = spatulaRef.current;
        if (sp.autoStirActive) {
          sp.autoStirElapsed += dt;
          sp.autoStirPhase += dt * 4.4;
          const rX = 0.24 + Math.sin(sp.autoStirPhase * 0.65) * 0.05;
          const rY = 0.24 + Math.cos(sp.autoStirPhase * 0.82) * 0.05;
          sp.targetX = 0.5 + Math.cos(sp.autoStirPhase) * rX;
          sp.targetY = 0.5 + Math.sin(sp.autoStirPhase * 1.15) * rY;
          if (sp.autoStirElapsed > 4.2) {
            sp.autoStirActive = false;
            setIsAutoStirring(false);
            studioAudio.updateStir(0);
            lastUniformityCheck = 0;
          }
        }

        if (sp.inBowl || sp.autoStirActive) {
          const prevX = sp.x;
          const prevY = sp.y;
          const lerp = Math.min(1, dt * (sp.autoStirActive ? 14 : 24));
          sp.x += (sp.targetX - sp.x) * lerp;
          sp.y += (sp.targetY - sp.y) * lerp;
          const speed = Math.hypot(sp.x - prevX, sp.y - prevY) / dt;
          sp.speedSmoothed = sp.speedSmoothed * 0.8 + Math.min(1, speed * 0.45) * 0.2;

          if (Math.hypot(sp.x - prevX, sp.y - prevY) > 0.0018) {
            applySpatulaStir(prevX, prevY, sp.x, sp.y, sp.autoStirActive ? 1.18 : 1.0);
            studioAudio.updateStir(sp.speedSmoothed);
            const targetAngle = Math.atan2(sp.y - prevY, sp.x - prevX) * 0.16 - 0.52;
            sp.angle += (targetAngle - sp.angle) * Math.min(1, dt * 10);
          } else {
            studioAudio.updateStir(0);
          }
        } else {
          // Rest gently along the rim edge of the bowl
          sp.x += (0.80 - sp.x) * Math.min(1, dt * 5);
          sp.y += (0.31 - sp.y) * Math.min(1, dt * 5);
          sp.angle += (-0.56 - sp.angle) * Math.min(1, dt * 5);
        }

        // Update spatula DOM transform directly (zero React re-render overhead!)
        if (spatulaElRef.current) {
          const bowl = bowlBoxRef.current;
          if (bowl) {
            const bw = bowl.clientWidth;
            const bh = bowl.clientHeight;
            const px = sp.x * bw;
            const py = sp.y * bh;
            const lift = sp.inBowl || sp.autoStirActive ? 0 : -6;
            const rotDeg = (sp.angle * 180) / Math.PI;
            spatulaElRef.current.style.transform = `translate3d(${px}px, ${py + lift}px, 0) rotate(${rotDeg}deg)`;
          }
        }

        // 4. Gentle viscous slump after fresh droplets land
        if (slumpFramesRef.current > 0) {
          slumpFramesRef.current--;
          if (slumpFramesRef.current % 2 === 0) {
            applyViscousSlump();
          }
        }

        // 5. Animate landing ripples
        const ripples = ripplesRef.current;
        if (ripples.length > 0) {
          for (let i = ripples.length - 1; i >= 0; i--) {
            ripples[i].radius += dt * 36;
            ripples[i].alpha *= 1 - dt * 4.5;
            if (ripples[i].radius >= ripples[i].maxRadius || ripples[i].alpha < 0.03) {
              ripples.splice(i, 1);
            }
          }
          gridDirtyRef.current = true;
        }

        // 6. Render dirty canvases
        if (gridDirtyRef.current) {
          renderBowlCanvas();
          gridDirtyRef.current = false;
        }
        if (streamChanged || streams.length === 0) {
          renderStreams();
        }

        // 7. Periodically compute uniformity & notify parent match scorer
        if (now - lastUniformityCheck > 140 && (sp.inBowl || sp.autoStirActive || streams.length > 0 || sq.id !== null)) {
          lastUniformityCheck = now;
          updateUniformityAndNotify();
        }

        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
      return () => {
        cancelAnimationFrame(rafId);
        studioAudio.stopSqueeze();
        studioAudio.stopStir();
      };
    }, [
      applySpatulaStir,
      applyViscousSlump,
      depositBlob,
      getBowlTargetStagePos,
      getNozzleStagePos,
      onAddPigment,
      renderBowlCanvas,
      renderStreams,
      updateUniformityAndNotify,
    ]);

    const totalMl = getTotalVolume(recipe);
    const hasPaint = totalMl >= 0.05;

    return (
      <div
        ref={stageRef}
        className="relative w-full flex flex-col items-center justify-between touch-none select-none overflow-visible"
      >
        {/* Top Row: 5 Realistic Squeezable Metal Paint Tubes in a natural arc */}
        <div className="relative z-20 w-full max-w-[460px] flex items-end justify-between px-1.5 sm:px-3 pt-1 pb-2">
          {PIGMENT_ORDER.map((id) => {
            const cfg = TUBE_ARC[id];
            return (
              <div
                key={id}
                className="flex-1 flex justify-center"
                style={{
                  transform: `translateY(${cfg.liftPx}px)`,
                }}
              >
                <PaintTube
                  pigment={PIGMENTS[id]}
                  usedMl={recipe[id]}
                  isSqueezing={activeTube === id}
                  pressAmount={pressAmounts[id]}
                  tiltDeg={cfg.tilt}
                  nozzleRef={(pid, el) => {
                    nozzleEls.current[pid] = el;
                  }}
                  onSqueezeStart={handleSqueezeStart}
                  onSqueezeEnd={handleSqueezeEnd}
                  disabled={disabled}
                />
              </div>
            );
          })}
        </div>

        {/* Dynamic Viscous Falling Paint Stream Overlay Canvas */}
        <canvas
          ref={streamCanvasRef}
          className="absolute inset-0 z-30 pointer-events-none w-full h-full"
          aria-hidden="true"
        />

        {/* Lower Section: Realistic Elevated Glazed Ceramic Mixing Bowl + Stir Button */}
        <div className="relative z-10 w-full max-w-[440px] flex flex-col items-center mt-8 sm:mt-10 px-2 pb-1">
          {/* Auto Stir & Mixing Status Strip floating cleanly beside the bowl */}
          <div className="absolute -top-7 right-3 sm:right-5 z-40 flex items-center gap-2">
            <button
              type="button"
              onClick={toggleAutoStir}
              disabled={!hasPaint || disabled}
              aria-label={isAutoStirring ? 'Stop auto stirring' : 'Auto stir paint'}
              className={`min-h-[42px] px-3.5 rounded-full flex items-center gap-1.5 text-xs font-semibold border transition-all whitespace-nowrap shrink-0 shadow-sm ${
                isAutoStirring
                  ? 'bg-neutral-900 text-white border-neutral-900'
                  : hasPaint
                    ? 'bg-white/90 text-neutral-900 border-neutral-900/12 hover:bg-white active:scale-95'
                    : 'bg-white/55 text-neutral-400 border-neutral-900/8 cursor-not-allowed'
              }`}
            >
              {isAutoStirring ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <RotateCw className={`w-3.5 h-3.5 ${hasPaint && uniformityUI < 0.88 ? 'text-amber-600' : ''}`} />
                  <span>Auto Stir</span>
                </>
              )}
            </button>
          </div>

          {/* 3D Glazed Ceramic Mixing Bowl Wrapper */}
          <div
            className="relative w-full max-w-[360px] mx-auto"
            style={{ aspectRatio: '1 / 0.72' }}
          >
            {/* Soft directional studio table contact shadow */}
            <div
              className="absolute left-[11%] right-[9%] bottom-[2%] h-[28%] rounded-[50%] pointer-events-none"
              style={{
                background:
                  'radial-gradient(ellipse at 48% 50%, rgba(28,26,23,0.34) 0%, rgba(28,26,23,0.16) 46%, rgba(28,26,23,0) 76%)',
                filter: 'blur(6px)',
              }}
            />

            {/* Ceramic Outer Bowl Shell & Thick Rim SVG */}
            <svg
              viewBox="0 0 360 260"
              className="w-full h-full block pointer-events-none"
              aria-hidden="true"
            >
              <defs>
                {/* Exterior porcelain glaze wrap */}
                <linearGradient id="bowl-outer-grad" x1="0" y1="0" x2="1" y2="0.15">
                  <stop offset="0%" stopColor="#cfc9be" />
                  <stop offset="22%" stopColor="#f3f1ec" />
                  <stop offset="48%" stopColor="#e8e4dc" />
                  <stop offset="76%" stopColor="#cbc5ba" />
                  <stop offset="100%" stopColor="#aba599" />
                </linearGradient>

                {/* Vertical belly underside AO */}
                <linearGradient id="bowl-belly-ao" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="rgba(0,0,0,0)" />
                  <stop offset="55%" stopColor="rgba(36,33,28,0.08)" />
                  <stop offset="100%" stopColor="rgba(26,24,20,0.34)" />
                </linearGradient>

                {/* Thick glazed porcelain rim */}
                <linearGradient id="bowl-rim-grad" x1="0.1" y1="0" x2="0.9" y2="1">
                  <stop offset="0%" stopColor="#faf9f6" />
                  <stop offset="40%" stopColor="#efede8" />
                  <stop offset="75%" stopColor="#d5d1c9" />
                  <stop offset="100%" stopColor="#c4bfb6" />
                </linearGradient>

                {/* Recessed ceramic inner basin */}
                <radialGradient id="bowl-inner-basin" cx="46%" cy="38%" r="60%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="52%" stopColor="#f1eee8" />
                  <stop offset="82%" stopColor="#dad5cb" />
                  <stop offset="100%" stopColor="#c3bdb2" />
                </radialGradient>

                {/* Upper-left interior cast rim shadow */}
                <radialGradient id="bowl-inner-shadow" cx="55%" cy="62%" r="58%">
                  <stop offset="68%" stopColor="rgba(0,0,0,0)" />
                  <stop offset="100%" stopColor="rgba(28,25,20,0.22)" />
                </radialGradient>

                <clipPath id="bowl-inner-clip">
                  <ellipse cx="180" cy="108" rx="154" ry="86" />
                </clipPath>
              </defs>

              {/* Outer ceramic body skirt */}
              <path
                d="M 14 108 C 14 195, 76 244, 180 244 C 284 244, 346 195, 346 108 Z"
                fill="url(#bowl-outer-grad)"
              />
              {/* Outer vertical occlusion shading */}
              <path
                d="M 14 108 C 14 195, 76 244, 180 244 C 284 244, 346 195, 346 108 Z"
                fill="url(#bowl-belly-ao)"
              />
              {/* Subtle studio glaze specular reflection on outer belly */}
              <path
                d="M 62 152 Q 86 202, 134 222 Q 112 198, 92 162 Z"
                fill="rgba(255,255,255,0.44)"
              />
              {/* Foot ring hint */}
              <ellipse cx="180" cy="242" rx="74" ry="8" fill="rgba(45,42,36,0.16)" />

              {/* Thick rounded porcelain rim */}
              <ellipse
                cx="180"
                cy="108"
                rx="166"
                ry="95"
                fill="url(#bowl-rim-grad)"
                stroke="rgba(60,55,48,0.16)"
                strokeWidth="1.2"
              />

              {/* Crisp specular highlight on front-left porcelain rim */}
              <path
                d="M 38 148 A 164 93 0 0 0 218 201"
                fill="none"
                stroke="rgba(255,255,255,0.75)"
                strokeWidth="2.5"
                strokeLinecap="round"
              />

              {/* Recessed inner ceramic basin */}
              <ellipse cx="180" cy="108" rx="154" ry="86" fill="url(#bowl-inner-basin)" />
              <g clipPath="url(#bowl-inner-clip)">
                {/* Faint wheel-thrown ceramic lathe grooves */}
                <ellipse cx="180" cy="112" rx="126" ry="68" fill="none" stroke="rgba(120,114,104,0.08)" strokeWidth="1" />
                <ellipse cx="180" cy="115" rx="92" ry="48" fill="none" stroke="rgba(120,114,104,0.07)" strokeWidth="1" />
                <ellipse cx="180" cy="118" rx="56" ry="29" fill="none" stroke="rgba(120,114,104,0.06)" strokeWidth="0.9" />
                {/* Upper interior cast shadow from overhanging rim */}
                <ellipse cx="180" cy="120" rx="158" ry="90" fill="url(#bowl-inner-shadow)" />
                {/* Soft overhead studio softbox curved glint on empty porcelain */}
                <path
                  d="M 56 88 Q 112 40, 212 38"
                  fill="none"
                  stroke="rgba(255,255,255,0.68)"
                  strokeWidth="6"
                  strokeLinecap="round"
                  opacity="0.55"
                />
              </g>
            </svg>

            {/* Interactive Bowl Inner Ellipse: Hosts Kubelka-Munk Wet Pigment Canvas & Pointer Stirring */}
            <div
              ref={bowlBoxRef}
              role="application"
              aria-label="Ceramic paint mixing bowl. Drag inside to stir pigments with the spatula."
              onPointerDown={handleBowlPointerDown}
              onPointerMove={handleBowlPointerMove}
              onPointerUp={handleBowlPointerUp}
              onPointerCancel={handleBowlPointerUp}
              onLostPointerCapture={handleBowlPointerUp}
              className={`absolute overflow-hidden rounded-[50%] touch-none ${
                hasPaint ? (isDraggingSpatula ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'
              }`}
              style={{
                left: '7.22%',
                top: '8.46%',
                width: '85.56%',
                height: '66.15%',
              }}
            >
              {/* High-res Kubelka-Munk Fluid Advection + Specular Impasto Canvas */}
              <canvas
                ref={paintCanvasRef}
                width={GRID}
                height={GRID}
                className="w-full h-full block pointer-events-none"
                style={{ imageRendering: 'auto' }}
              />

              {/* Subtle ceramic window reflection curved OVER wet glossy paint */}
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  background:
                    'radial-gradient(ellipse 64% 28% at 32% 18%, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0) 72%)',
                }}
              />

              {/* Empty bowl quiet invitation */}
              {!hasPaint && showHintTip && !hasInteracted && (
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-6">
                  <p className="text-xs sm:text-sm font-medium text-neutral-500 tracking-tight">
                    Hold any paint tube to squeeze
                  </p>
                  <p className="text-[11px] text-neutral-400 mt-0.5">
                    Then drag inside the bowl to stir
                  </p>
                </div>
              )}
            </div>

            {/* Draggable Realistic Brushed-Steel Palette Knife / Spatula */}
            <div
              ref={spatulaElRef}
              className="absolute top-0 left-0 z-20 pointer-events-none origin-[14%_86%]"
              style={{
                width: '126px',
                height: '126px',
                marginLeft: '-18px',
                marginTop: '-108px',
                transform: 'translate3d(260px, 82px, 0) rotate(-32deg)',
                filter: isDraggingSpatula || isAutoStirring
                  ? 'drop-shadow(0 12px 10px rgba(20,18,15,0.34))'
                  : 'drop-shadow(0 8px 8px rgba(20,18,15,0.22))',
              }}
              aria-hidden="true"
            >
              <svg viewBox="0 0 120 120" className="w-full h-full overflow-visible">
                <defs>
                  {/* Brushed steel blade gradient */}
                  <linearGradient id="spatula-steel" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#f5f6f8" />
                    <stop offset="35%" stopColor="#b9bdc3" />
                    <stop offset="68%" stopColor="#e1e4e8" />
                    <stop offset="100%" stopColor="#72767c" />
                  </linearGradient>
                  {/* Warm walnut wood handle */}
                  <linearGradient id="spatula-wood" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#8c5a37" />
                    <stop offset="45%" stopColor="#5d3820" />
                    <stop offset="100%" stopColor="#3c2212" />
                  </linearGradient>
                </defs>
                {/* Angled stainless palette blade */}
                <path
                  d="M 10 106 C 6 98, 12 86, 26 74 L 46 58 L 54 66 L 34 86 C 24 98, 16 112, 10 106 Z"
                  fill="url(#spatula-steel)"
                  stroke="rgba(40,42,46,0.45)"
                  strokeWidth="0.9"
                />
                {/* Crisp metallic tip paint dip matching live mixed color! */}
                {hasPaint && (
                  <path
                    d="M 10 106 C 6 99, 11 89, 21 80 L 29 88 C 20 98, 15 109, 10 106 Z"
                    fill={`rgb(${mixPigments(recipe).r}, ${mixPigments(recipe).g}, ${mixPigments(recipe).b})`}
                    opacity="0.92"
                  />
                )}
                {/* Steel cranked neck */}
                <path
                  d="M 46 58 L 62 46 L 68 52 L 54 66 Z"
                  fill="url(#spatula-steel)"
                  stroke="rgba(35,38,42,0.45)"
                  strokeWidth="0.8"
                />
                {/* Brass ferrule collar */}
                <path
                  d="M 60 44 L 68 38 L 75 45 L 67 51 Z"
                  fill="#c7a568"
                  stroke="rgba(60,42,15,0.45)"
                  strokeWidth="0.7"
                />
                {/* Turned walnut handle */}
                <path
                  d="M 68 38 L 104 6 C 110 2, 118 10, 112 16 L 75 45 Z"
                  fill="url(#spatula-wood)"
                  stroke="rgba(25,14,8,0.4)"
                  strokeWidth="0.8"
                />
                {/* Subtle glossy wood highlight */}
                <line
                  x1="74"
                  y1="38"
                  x2="106"
                  y2="10"
                  stroke="rgba(255,225,195,0.38)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          </div>

          {/* Quiet mix texture status line under the bowl */}
          <div className="mt-1 flex items-center justify-center gap-2 text-xs text-neutral-600">
            <span className="font-mono tabular-nums font-medium text-neutral-800">
              {totalMl.toFixed(1)} ml
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {!hasPaint
                ? 'Empty bowl'
                : uniformityUI >= 0.88
                  ? 'Smoothly blended'
                  : uniformityUI >= 0.58
                    ? 'Marbling — keep stirring'
                    : 'Unmixed pigments — stir bowl'}
            </span>
          </div>
        </div>
      </div>
    );
  }
);
