import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Car,
  Eraser,
  Home,
  Paintbrush,
  RotateCcw,
  Upload,
  Eye,
  Undo2,
} from 'lucide-react';
import { RGB, rgbToHex } from '../lib/pigmentMath';
import { SavedPaletteColor } from '../lib/paletteStorage';

type PreviewTab = 'house' | 'car' | 'photo';
type HouseSurface = 'siding' | 'door' | 'trim';

interface PreviewPanelProps {
  mixedRgb: RGB;
  hasPaint: boolean;
  savedPalette: SavedPaletteColor[];
}

// Convert RGB -> HSL [0..1]
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

// Compute slight shaded tint for architectural depth while keeping hue true
function shadeHex(rgb: RGB, factor: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor)));
  return `rgb(${clamp(rgb.r)}, ${clamp(rgb.g)}, ${clamp(rgb.b)})`;
}

function mixWithWhite(rgb: RGB, amount: number): string {
  const r = Math.round(rgb.r + (255 - rgb.r) * amount);
  const g = Math.round(rgb.g + (255 - rgb.g) * amount);
  const b = Math.round(rgb.b + (255 - rgb.b) * amount);
  return `rgb(${r}, ${g}, ${b})`;
}

export const PreviewPanel: React.FC<PreviewPanelProps> = ({
  mixedRgb,
  hasPaint,
  savedPalette,
}) => {
  const [tab, setTab] = useState<PreviewTab>('house');
  const [overrideRgb, setOverrideRgb] = useState<RGB | null>(null);
  const [houseSurface, setHouseSurface] = useState<HouseSurface>('siding');
  const [carMetallic, setCarMetallic] = useState(0.7);

  // Custom photo state
  const [photoSrc, setPhotoSrc] = useState<string | null>(null);
  const [tool, setTool] = useState<'brush' | 'eraser'>('brush');
  const [brushSize, setBrushSize] = useState(28);
  const [blendStrength, setBlendStrength] = useState(0.85);
  const [showOriginal, setShowOriginal] = useState(false);
  const [hasMaskStrokes, setHasMaskStrokes] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskHistoryRef = useRef<ImageData[]>([]);
  const drawingRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const activeRgb: RGB = overrideRgb ?? (hasPaint ? mixedRgb : { r: 132, g: 158, b: 145 });
  const activeHex = rgbToHex(activeRgb);

  // Reset override automatically if user mixes fresh paint
  useEffect(() => {
    setOverrideRgb(null);
  }, [mixedRgb.r, mixedRgb.g, mixedRgb.b]);

  // Composite custom photo with luminance-preserving recoloring through the painted mask
  const renderPhotoComposite = useCallback(() => {
    const disp = displayCanvasRef.current;
    const orig = origCanvasRef.current;
    const mask = maskCanvasRef.current;
    if (!disp || !orig || !mask) return;
    const dCtx = disp.getContext('2d');
    const oCtx = orig.getContext('2d');
    const mCtx = mask.getContext('2d');
    if (!dCtx || !oCtx || !mCtx) return;

    const w = orig.width;
    const h = orig.height;
    if (w === 0 || h === 0) return;

    if (showOriginal) {
      dCtx.drawImage(orig, 0, 0);
      return;
    }

    const origData = oCtx.getImageData(0, 0, w, h);
    const maskData = mCtx.getImageData(0, 0, w, h);
    const out = dCtx.createImageData(w, h);
    const o = origData.data;
    const m = maskData.data;
    const dst = out.data;

    const [tH, tS, tL] = rgbToHsl(activeRgb.r, activeRgb.g, activeRgb.b);

    for (let i = 0; i < o.length; i += 4) {
      const mAlpha = (m[i + 3] / 255) * blendStrength;
      if (mAlpha < 0.005) {
        dst[i] = o[i];
        dst[i + 1] = o[i + 1];
        dst[i + 2] = o[i + 2];
        dst[i + 3] = 255;
        continue;
      }

      // Luminance-preserving recolorization so shadows, textures, brick, and highlights stay real!
      const [, , oL] = rgbToHsl(o[i], o[i + 1], o[i + 2]);
      const targetL = Math.max(0.06, Math.min(0.95, oL * 0.72 + tL * 0.34));
      const [rr, rg, rb] = hslToRgb(tH, Math.min(0.95, tS * 1.05), targetL);

      dst[i] = Math.round(o[i] * (1 - mAlpha) + rr * mAlpha);
      dst[i + 1] = Math.round(o[i + 1] * (1 - mAlpha) + rg * mAlpha);
      dst[i + 2] = Math.round(o[i + 2] * (1 - mAlpha) + rb * mAlpha);
      dst[i + 3] = 255;
    }

    dCtx.putImageData(out, 0, 0);
  }, [activeRgb.r, activeRgb.g, activeRgb.b, blendStrength, showOriginal]);

  // Track which photo URL is currently loaded into offscreen canvases so sliders never wipe the mask
  const loadedPhotoRef = useRef<string | null>(null);

  // Load uploaded image into offscreen canvases (100% client-side)
  useEffect(() => {
    if (!photoSrc || tab !== 'photo') return;
    if (loadedPhotoRef.current === photoSrc) {
      renderPhotoComposite();
      return;
    }
    const img = new Image();
    img.onload = () => {
      const maxDim = 640;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));

      const disp = displayCanvasRef.current;
      const orig = origCanvasRef.current;
      const mask = maskCanvasRef.current;
      if (!disp || !orig || !mask) return;

      disp.width = orig.width = mask.width = w;
      disp.height = orig.height = mask.height = h;
      const oCtx = orig.getContext('2d');
      const mCtx = mask.getContext('2d');
      if (!oCtx || !mCtx) return;

      oCtx.drawImage(img, 0, 0, w, h);
      mCtx.clearRect(0, 0, w, h);
      maskHistoryRef.current = [];
      loadedPhotoRef.current = photoSrc;
      setHasMaskStrokes(false);
      renderPhotoComposite();
    };
    img.src = photoSrc;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoSrc, tab]);

  useEffect(() => {
    if (photoSrc && tab === 'photo' && loadedPhotoRef.current === photoSrc) {
      renderPhotoComposite();
    }
  }, [activeRgb, blendStrength, showOriginal, photoSrc, tab, renderPhotoComposite]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoSrc(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const drawMaskStroke = (fromX: number, fromY: number, toX: number, toY: number) => {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = 'rgba(255,255,255,1)';
    ctx.fillStyle = 'rgba(255,255,255,1)';
    ctx.lineWidth = brushSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(fromX, fromY);
    ctx.lineTo(toX, toY);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(toX, toY, brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    setHasMaskStrokes(true);
    renderPhotoComposite();
  };

  const handlePhotoPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mask = maskCanvasRef.current;
    if (!mask || showOriginal) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    const mCtx = mask.getContext('2d');
    if (mCtx) {
      maskHistoryRef.current = [...maskHistoryRef.current.slice(-11), mCtx.getImageData(0, 0, mask.width, mask.height)];
    }
    const pt = getCanvasPoint(e);
    drawingRef.current = { active: true, lastX: pt.x, lastY: pt.y };
    drawMaskStroke(pt.x, pt.y, pt.x, pt.y);
  };

  const handlePhotoPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current.active) return;
    e.preventDefault();
    const pt = getCanvasPoint(e);
    drawMaskStroke(drawingRef.current.lastX, drawingRef.current.lastY, pt.x, pt.y);
    drawingRef.current.lastX = pt.x;
    drawingRef.current.lastY = pt.y;
  };

  const handlePhotoPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    drawingRef.current.active = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  const handleUndoMask = () => {
    const mask = maskCanvasRef.current;
    if (!mask || maskHistoryRef.current.length === 0) return;
    const prev = maskHistoryRef.current[maskHistoryRef.current.length - 1];
    maskHistoryRef.current = maskHistoryRef.current.slice(0, -1);
    const mCtx = mask.getContext('2d');
    if (mCtx && prev) {
      mCtx.putImageData(prev, 0, 0);
      renderPhotoComposite();
    }
  };

  const handleClearMask = () => {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const mCtx = mask.getContext('2d');
    if (mCtx) {
      mCtx.clearRect(0, 0, mask.width, mask.height);
      maskHistoryRef.current = [];
      setHasMaskStrokes(false);
      renderPhotoComposite();
    }
  };

  // Surface colors for house preview
  const sidingColor = houseSurface === 'siding' ? activeHex : '#EAE6DD';
  const sidingShadow = houseSurface === 'siding' ? shadeHex(activeRgb, 0.78) : '#C8C2B7';
  const sidingLight = houseSurface === 'siding' ? mixWithWhite(activeRgb, 0.14) : '#F5F2EC';
  const doorColor = houseSurface === 'door' ? activeHex : '#5E3B25';
  const doorShade = houseSurface === 'door' ? shadeHex(activeRgb, 0.74) : '#3D2516';
  const trimColor = houseSurface === 'trim' ? activeHex : '#F7F5F0';

  return (
    <div className="flex flex-col gap-4 w-full">
      {/* Surface Preview Segmented Selector */}
      <div className="flex items-center gap-1 p-1 bg-neutral-900/6 rounded-xl">
        <button
          type="button"
          onClick={() => setTab('house')}
          className={`flex-1 min-h-[40px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
            tab === 'house'
              ? 'bg-white text-neutral-900 shadow-xs'
              : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          <Home className="w-3.5 h-3.5" />
          <span>House</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('car')}
          className={`flex-1 min-h-[40px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
            tab === 'car'
              ? 'bg-white text-neutral-900 shadow-xs'
              : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          <Car className="w-3.5 h-3.5" />
          <span>Car Body</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('photo')}
          className={`flex-1 min-h-[40px] rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
            tab === 'photo'
              ? 'bg-white text-neutral-900 shadow-xs'
              : 'text-neutral-600 hover:text-neutral-900'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Your Photo</span>
        </button>
      </div>

      {/* Active Color Chip Row */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-6 h-6 rounded-md border border-neutral-900/15 shadow-xs shrink-0"
            style={{ backgroundColor: activeHex }}
          />
          <span className="font-mono font-semibold text-neutral-900">{activeHex}</span>
          {!hasPaint && !overrideRgb && (
            <span className="text-neutral-400 truncate">Sample sage</span>
          )}
        </div>
        {savedPalette.length > 0 && (
          <div className="flex items-center gap-1 overflow-x-auto max-w-[180px] py-0.5">
            {savedPalette.slice(0, 6).map((sw) => (
              <button
                key={sw.id}
                type="button"
                onClick={() => setOverrideRgb(sw.rgb)}
                title={`Preview ${sw.name}`}
                className={`w-6 h-6 rounded-md border shrink-0 transition-transform ${
                  overrideRgb && rgbToHex(overrideRgb) === sw.hex
                    ? 'border-neutral-900 scale-110'
                    : 'border-neutral-900/15'
                }`}
                style={{ backgroundColor: sw.hex }}
              />
            ))}
          </div>
        )}
      </div>

      {/* 1. HOUSE EXTERIOR PREVIEW */}
      {tab === 'house' && (
        <div className="flex flex-col gap-3">
          <div className="relative w-full aspect-[16/11] rounded-2xl overflow-hidden border border-neutral-900/12 shadow-sm bg-[#b9cde0]">
            <svg viewBox="0 0 640 440" className="w-full h-full block" role="img" aria-label="Modern house exterior painted with your mixed color">
              <defs>
                <linearGradient id="sky-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#86a9cc" />
                  <stop offset="55%" stopColor="#c4d6e8" />
                  <stop offset="100%" stopColor="#ebe8e1" />
                </linearGradient>
                <linearGradient id="lawn-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6c8559" />
                  <stop offset="100%" stopColor="#46593a" />
                </linearGradient>
                <linearGradient id="roof-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3c4045" />
                  <stop offset="100%" stopColor="#23262a" />
                </linearGradient>
                <linearGradient id="glass-reflect" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#d7e6f2" stopOpacity="0.9" />
                  <stop offset="38%" stopColor="#728ca3" stopOpacity="0.88" />
                  <stop offset="50%" stopColor="#263340" stopOpacity="0.94" />
                  <stop offset="76%" stopColor="#4c6478" stopOpacity="0.9" />
                  <stop offset="100%" stopColor="#1c252e" stopOpacity="0.96" />
                </linearGradient>
                <linearGradient id="siding-wall-light" x1="0" y1="0" x2="1" y2="0.2">
                  <stop offset="0%" stopColor={sidingLight} />
                  <stop offset="68%" stopColor={sidingColor} />
                  <stop offset="100%" stopColor={sidingShadow} />
                </linearGradient>
                <linearGradient id="eave-ao" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="rgba(18,22,28,0.42)" />
                  <stop offset="100%" stopColor="rgba(18,22,28,0)" />
                </linearGradient>
                <linearGradient id="door-shade" x1="0" y1="0" x2="1" y2="0.3">
                  <stop offset="0%" stopColor={doorColor} />
                  <stop offset="100%" stopColor={doorShade} />
                </linearGradient>
                <linearGradient id="drive-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#b5b2ab" />
                  <stop offset="100%" stopColor="#94918a" />
                </linearGradient>
              </defs>

              {/* Soft daytime sky & distant cloud veil */}
              <rect x="0" y="0" width="640" height="310" fill="url(#sky-grad)" />
              <ellipse cx="145" cy="76" rx="95" ry="20" fill="rgba(255,255,255,0.34)" />
              <ellipse cx="505" cy="64" rx="115" ry="18" fill="rgba(255,255,255,0.28)" />

              {/* Soft distant hedge trees */}
              <ellipse cx="62" cy="272" rx="74" ry="52" fill="#4f6742" />
              <ellipse cx="585" cy="268" rx="82" ry="58" fill="#435838" />
              <ellipse cx="118" cy="285" rx="46" ry="30" fill="#5b754b" />

              {/* Lawn & concrete walkway */}
              <rect x="0" y="308" width="640" height="132" fill="url(#lawn-grad)" />
              <polygon points="274,344 336,344 366,440 242,440" fill="url(#drive-grad)" />
              {/* Stone step path */}
              <rect x="268" y="334" width="74" height="12" rx="2" fill="#cfc9be" stroke="rgba(0,0,0,0.14)" />
              <rect x="275" y="324" width="60" height="10" rx="2" fill="#dfdacf" stroke="rgba(0,0,0,0.12)" />

              {/* Main house ground ambient shadow */}
              <ellipse cx="320" cy="336" rx="228" ry="16" fill="rgba(22,30,18,0.34)" />

              {/* Left garage wing (slightly recessed in shadow) */}
              <rect x="108" y="206" width="136" height="126" fill={sidingShadow} />
              {/* Clapboard shadow grooves on garage */}
              {Array.from({ length: 12 }).map((_, i) => (
                <line key={i} x1="108" y1={216 + i * 10} x2="244" y2={216 + i * 10} stroke="rgba(0,0,0,0.08)" strokeWidth="1" />
              ))}
              {/* Garage roof fascia */}
              <polygon points="94,208 246,208 246,192 108,192" fill="url(#roof-grad)" />
              <rect x="94" y="204" width="152" height="5" fill={trimColor} />
              {/* Garage recessed modern door */}
              <rect x="128" y="236" width="96" height="96" fill="#e6e4de" stroke={trimColor} strokeWidth="5" />
              {Array.from({ length: 4 }).map((_, i) => (
                <rect key={i} x="131" y={239 + i * 23} width="90" height="20" fill="rgba(0,0,0,0.03)" stroke="rgba(0,0,0,0.1)" strokeWidth="0.7" />
              ))}
              {/* Top garage glass slats */}
              {[0, 1, 2, 3].map((i) => (
                <rect key={i} x={134 + i * 22} y="242" width="16" height="12" fill="url(#glass-reflect)" />
              ))}

              {/* Primary Two-Story Architectural Volume */}
              <rect x="234" y="136" width="290" height="198" fill="url(#siding-wall-light)" />
              {/* Clapboard horizontal lap siding lines for realistic surface depth */}
              {Array.from({ length: 20 }).map((_, i) => (
                <line
                  key={i}
                  x1="234"
                  y1={146 + i * 9.5}
                  x2="524"
                  y2={146 + i * 9.5}
                  stroke="rgba(0,0,0,0.075)"
                  strokeWidth="1"
                />
              ))}
              {/* Right side shaded facade */}
              <polygon points="524,136 558,154 558,322 524,334" fill={sidingShadow} />
              <polygon points="524,136 558,154 558,322 524,334" fill="rgba(0,0,0,0.18)" />

              {/* Cast eave shadow right beneath roofline */}
              <rect x="234" y="136" width="290" height="22" fill="url(#eave-ao)" />

              {/* Gable Roof */}
              <polygon points="214,142 379,56 544,142" fill="url(#roof-grad)" />
              <polygon points="379,56 544,142 566,154 524,140" fill="#1f2226" />
              {/* Crisp Fascia Trim */}
              <polyline
                points="214,142 379,58 544,142"
                fill="none"
                stroke={trimColor}
                strokeWidth="7"
                strokeLinejoin="round"
              />
              {/* Corner Vertical Trim Boards */}
              <rect x="232" y="136" width="8" height="198" fill={trimColor} opacity="0.96" />
              <rect x="518" y="136" width="8" height="198" fill={trimColor} opacity="0.92" />

              {/* Lower Entry Porch Roof */}
              <polygon points="256,238 352,238 344,224 264,224" fill="url(#roof-grad)" />
              <rect x="256" y="236" width="96" height="5" fill={trimColor} />
              <rect x="262" y="241" width="86" height="12" fill="url(#eave-ao)" />
              {/* Porch columns */}
              <rect x="261" y="241" width="8" height="90" fill={trimColor} />
              <rect x="341" y="241" width="8" height="90" fill={trimColor} />

              {/* Front Door */}
              <rect x="282" y="250" width="46" height="80" fill="url(#door-shade)" stroke={trimColor} strokeWidth="4" />
              {/* Recessed door panels & vertical glass */}
              <rect x="292" y="260" width="12" height="36" fill="url(#glass-reflect)" stroke="rgba(0,0,0,0.2)" strokeWidth="0.8" />
              <rect x="309" y="260" width="12" height="36" fill="url(#glass-reflect)" stroke="rgba(0,0,0,0.2)" strokeWidth="0.8" />
              <circle cx="322" cy="298" r="2.2" fill="#d9c38c" />
              {/* Warm porch sconce */}
              <rect x="272" y="264" width="5" height="10" rx="1" fill="#2b2c30" />
              <ellipse cx="274.5" cy="272" rx="6" ry="5" fill="rgba(255,222,148,0.45)" />

              {/* Windows with glossy glass reflections & trim frames */}
              {[
                { x: 266, y: 158, w: 68, h: 52 },
                { x: 398, y: 158, w: 86, h: 52 },
                { x: 396, y: 242, w: 92, h: 68 },
              ].map((win, idx) => (
                <g key={idx}>
                  {/* Cast sill shadow */}
                  <rect x={win.x - 2} y={win.y + win.h + 2} width={win.w + 4} height="8" fill="rgba(18,22,28,0.16)" />
                  <rect x={win.x - 5} y={win.y - 5} width={win.w + 10} height={win.h + 10} fill={trimColor} />
                  <rect x={win.x} y={win.y} width={win.w} height={win.h} fill="url(#glass-reflect)" />
                  {/* Mullions */}
                  <line x1={win.x + win.w / 2} y1={win.y} x2={win.x + win.w / 2} y2={win.y + win.h} stroke={trimColor} strokeWidth="2.8" />
                  <line x1={win.x} y1={win.y + win.h / 2} x2={win.x + win.w} y2={win.y + win.h / 2} stroke={trimColor} strokeWidth="2.2" />
                  {/* Subtle sunlit reflection streak */}
                  <polygon
                    points={`${win.x + 6},${win.y + 4} ${win.x + 24},${win.y + 4} ${win.x + 12},${win.y + win.h - 4} ${win.x + 2},${win.y + win.h - 4}`}
                    fill="rgba(255,255,255,0.22)"
                  />
                </g>
              ))}

              {/* Architectural Foundation Shrubs */}
              <ellipse cx="236" cy="330" rx="22" ry="15" fill="#415a33" />
              <ellipse cx="246" cy="328" rx="14" ry="11" fill="#5b7a44" />
              <ellipse cx="412" cy="332" rx="28" ry="16" fill="#3a522d" />
              <ellipse cx="458" cy="330" rx="24" ry="14" fill="#516f3d" />
              <ellipse cx="496" cy="334" rx="20" ry="12" fill="#3f5732" />
            </svg>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-neutral-600">Apply paint to</span>
            <div className="flex items-center gap-1 p-0.5 bg-neutral-900/6 rounded-lg">
              {(['siding', 'door', 'trim'] as HouseSurface[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setHouseSurface(s)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold capitalize transition-colors ${
                    houseSurface === s
                      ? 'bg-white text-neutral-900 shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  {s === 'siding' ? 'Exterior' : s === 'door' ? 'Door' : 'Trim'}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 2. CAR BODY PREVIEW */}
      {tab === 'car' && (
        <div className="flex flex-col gap-3">
          <div className="relative w-full aspect-[16/10] rounded-2xl overflow-hidden border border-neutral-900/12 shadow-sm bg-[#dcdcd9]">
            <svg viewBox="0 0 640 400" className="w-full h-full block" role="img" aria-label="Modern sports coupe painted with your mixed color">
              <defs>
                {/* Studio cyclorama background */}
                <linearGradient id="car-studio-bg" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#ecebe7" />
                  <stop offset="62%" stopColor="#d5d3ce" />
                  <stop offset="65%" stopColor="#b9b6b0" />
                  <stop offset="100%" stopColor="#8d8a84" />
                </linearGradient>

                {/* Metallic automotive clearcoat vertical wrap */}
                <linearGradient id="car-body-coat" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={mixWithWhite(activeRgb, 0.24 * carMetallic + 0.06)} />
                  <stop offset="30%" stopColor={activeHex} />
                  <stop offset="56%" stopColor={shadeHex(activeRgb, 0.72)} />
                  <stop offset="68%" stopColor={mixWithWhite(activeRgb, 0.16 * carMetallic)} />
                  <stop offset="100%" stopColor={shadeHex(activeRgb, 0.45)} />
                </linearGradient>

                {/* Side fender crease highlight */}
                <linearGradient id="car-clearcoat-sweep" x1="0" y1="0" x2="1" y2="0.2">
                  <stop offset="0%" stopColor="rgba(255,255,255,0)" />
                  <stop offset="28%" stopColor={`rgba(255,255,255,${(0.32 + carMetallic * 0.28).toFixed(2)})`} />
                  <stop offset="55%" stopColor={`rgba(255,255,255,${(0.06 + carMetallic * 0.12).toFixed(2)})`} />
                  <stop offset="82%" stopColor={`rgba(255,255,255,${(0.26 + carMetallic * 0.22).toFixed(2)})`} />
                  <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                </linearGradient>

                {/* Tinted cabin glass */}
                <linearGradient id="car-glass" x1="0.1" y1="0" x2="0.9" y2="1">
                  <stop offset="0%" stopColor="#46515c" />
                  <stop offset="35%" stopColor="#1b222a" />
                  <stop offset="52%" stopColor="#566370" />
                  <stop offset="70%" stopColor="#14191f" />
                  <stop offset="100%" stopColor="#28313a" />
                </linearGradient>

                {/* Brushed alloy rim */}
                <radialGradient id="wheel-alloy" cx="42%" cy="38%" r="60%">
                  <stop offset="0%" stopColor="#f1f2f4" />
                  <stop offset="45%" stopColor="#adb1b8" />
                  <stop offset="85%" stopColor="#575b62" />
                  <stop offset="100%" stopColor="#2c2f35" />
                </radialGradient>

                {/* Ground floor reflection shadow */}
                <radialGradient id="car-floor-ao" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="rgba(14,15,17,0.72)" />
                  <stop offset="68%" stopColor="rgba(14,15,17,0.38)" />
                  <stop offset="100%" stopColor="rgba(14,15,17,0)" />
                </radialGradient>
              </defs>

              <rect width="640" height="400" fill="url(#car-studio-bg)" />

              {/* Soft overhead studio softbox light bar */}
              <rect x="110" y="26" width="420" height="10" rx="5" fill="rgba(255,255,255,0.72)" />

              {/* Grounded contact shadow & subtle painted floor bounce */}
              <ellipse cx="322" cy="296" rx="255" ry="28" fill="url(#car-floor-ao)" />
              <ellipse cx="322" cy="306" rx="215" ry="12" fill={activeHex} opacity="0.16" />

              {/* Main sculpted fastback coupe body silhouette */}
              <path
                d="M 68 260
                   C 62 246, 68 220, 86 206
                   C 122 184, 174 176, 218 168
                   C 256 128, 306 108, 378 110
                   C 438 112, 492 138, 530 166
                   C 564 176, 578 194, 578 218
                   C 578 238, 572 252, 560 264
                   L 522 268
                   L 460 268
                   L 200 268
                   L 106 268
                   Z"
                fill="url(#car-body-coat)"
                stroke="rgba(18,20,24,0.28)"
                strokeWidth="1.2"
              />

              {/* Glossy clearcoat overhead studio reflection sweep */}
              <path
                d="M 90 212 C 148 184, 214 176, 260 172 C 330 166, 446 168, 558 188 L 552 204 C 440 186, 326 184, 250 192 C 190 198, 134 206, 90 226 Z"
                fill="url(#car-clearcoat-sweep)"
              />

              {/* Crisp waist shoulder crease */}
              <path
                d="M 86 226 C 178 212, 360 202, 564 214"
                fill="none"
                stroke="rgba(255,255,255,0.42)"
                strokeWidth="1.8"
              />
              <path
                d="M 192 252 L 452 252"
                fill="none"
                stroke="rgba(0,0,0,0.28)"
                strokeWidth="2.5"
                strokeLinecap="round"
              />

              {/* Lower rocker trim & front splitter */}
              <path d="M 68 258 L 116 268 L 520 268 L 566 256 L 560 266 L 516 274 L 110 274 L 66 264 Z" fill="#1b1d20" />

              {/* Tinted Greenhouse Windows */}
              <path
                d="M 232 168 C 266 134, 312 120, 376 121 C 424 122, 466 142, 496 166 L 342 172 L 232 168 Z"
                fill="url(#car-glass)"
                stroke="#161a1e"
                strokeWidth="3"
              />
              {/* B-pillar */}
              <line x1="358" y1="121" x2="352" y2="171" stroke="#181b1f" strokeWidth="6" />
              {/* Diagonal glass specular reflection */}
              <polygon points="274,132 316,122 292,169 252,168" fill="rgba(255,255,255,0.18)" />

              {/* Door panel cut lines & flush handle */}
              <path d="M 244 170 L 236 258" fill="none" stroke="rgba(0,0,0,0.26)" strokeWidth="1.2" />
              <path d="M 358 172 L 368 258" fill="none" stroke="rgba(0,0,0,0.22)" strokeWidth="1.2" />
              <rect x="334" y="196" width="24" height="4.5" rx="2" fill="#1c1f24" />
              <ellipse cx="256" cy="176" rx="14" ry="8" fill={shadeHex(activeRgb, 0.85)} stroke="rgba(0,0,0,0.28)" strokeWidth="1" />

              {/* Sculpted LED Headlight & Taillight */}
              <path d="M 80 206 C 98 198, 130 194, 144 202 L 134 214 C 110 214, 92 214, 78 214 Z" fill="#f3f8fc" stroke="rgba(0,0,0,0.3)" strokeWidth="0.9" />
              <path d="M 84 209 L 136 206" stroke="#c7e2ff" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M 556 184 L 576 192 L 574 206 L 546 198 Z" fill="#c7282b" stroke="rgba(0,0,0,0.3)" strokeWidth="0.9" />
              <line x1="550" y1="194" x2="573" y2="201" stroke="#ff7a7a" strokeWidth="2" strokeLinecap="round" />

              {/* Front & Rear Wheel Wells + Tires + Machined Alloy Spokes */}
              {[164, 474].map((cx) => (
                <g key={cx}>
                  <circle cx={cx} cy="264" r="52" fill="#121417" />
                  <circle cx={cx} cy="264" r="46" fill="#23262b" stroke="#15171a" strokeWidth="3" />
                  <circle cx={cx} cy="264" r="32" fill="url(#wheel-alloy)" stroke="#3b3f46" strokeWidth="1.5" />
                  {/* Inner brake rotor & subtle caliper */}
                  <circle cx={cx} cy="264" r="22" fill="#464b52" opacity="0.55" />
                  <path d={`M ${cx + 12} 248 A 18 18 0 0 1 ${cx + 16} 266`} fill="none" stroke="#c63532" strokeWidth="6" strokeLinecap="round" />
                  {/* 5 double-spoke machined alloy design */}
                  {[0, 72, 144, 216, 288].map((ang) => (
                    <g key={ang} transform={`rotate(${ang} ${cx} 264)`}>
                      <line x1={cx - 4} y1="264" x2={cx - 3} y2="233" stroke="#e5e7eb" strokeWidth="3.2" strokeLinecap="round" />
                      <line x1={cx + 4} y1="264" x2={cx + 3} y2="233" stroke="#c7cbd1" strokeWidth="2.8" strokeLinecap="round" />
                    </g>
                  ))}
                  <circle cx={cx} cy="264" r="7" fill="#1e2024" stroke="#d5d8de" strokeWidth="1.4" />
                </g>
              ))}
            </svg>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs font-medium text-neutral-600 whitespace-nowrap">
              Metallic sheen
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={carMetallic}
              onChange={(e) => setCarMetallic(Number(e.target.value))}
              className="studio-slider flex-1"
              aria-label="Metallic clearcoat sheen"
            />
            <span className="font-mono tabular-nums text-xs text-neutral-700 w-9 text-right">
              {Math.round(carMetallic * 100)}%
            </span>
          </div>
        </div>
      )}

      {/* 3. CUSTOM PHOTO UPLOAD + BRUSH/ERASER MASKING */}
      {tab === 'photo' && (
        <div className="flex flex-col gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />

          {!photoSrc ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full aspect-[16/11] rounded-2xl border-2 border-dashed border-neutral-900/20 bg-white/60 hover:bg-white hover:border-neutral-900/35 transition-colors flex flex-col items-center justify-center p-6 text-center gap-2"
            >
              <div className="w-12 h-12 rounded-xl bg-neutral-900/6 flex items-center justify-center text-neutral-700">
                <Upload className="w-6 h-6" />
              </div>
              <span className="text-sm font-semibold text-neutral-900">
                Upload a photo to recolor
              </span>
              <span className="text-xs text-neutral-500 max-w-[260px]">
                Brush over walls, cars, or furniture on your device. Lighting and shadows stay intact.
              </span>
            </button>
          ) : (
            <>
              <div className="relative w-full rounded-2xl overflow-hidden border border-neutral-900/12 bg-neutral-100 shadow-sm touch-none">
                <canvas
                  ref={displayCanvasRef}
                  onPointerDown={handlePhotoPointerDown}
                  onPointerMove={handlePhotoPointerMove}
                  onPointerUp={handlePhotoPointerUp}
                  onPointerCancel={handlePhotoPointerUp}
                  className="w-full h-auto block cursor-crosshair touch-none"
                />
                {/* Hidden working canvases */}
                <canvas ref={origCanvasRef} className="hidden" />
                <canvas ref={maskCanvasRef} className="hidden" />

                {!hasMaskStrokes && !showOriginal && (
                  <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 bg-neutral-900/75 text-white text-[11px] font-medium px-3 py-1 rounded-full pointer-events-none whitespace-nowrap">
                    Drag to paint the area you want to recolor
                  </div>
                )}
              </div>

              {/* Brush / Eraser / Undo / Replace toolbar */}
              <div className="grid grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() => setTool('brush')}
                  className={`min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1 border transition-colors ${
                    tool === 'brush'
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-900/12 hover:bg-neutral-50'
                  }`}
                >
                  <Paintbrush className="w-3.5 h-3.5" />
                  <span>Brush</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTool('eraser')}
                  className={`min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1 border transition-colors ${
                    tool === 'eraser'
                      ? 'bg-neutral-900 text-white border-neutral-900'
                      : 'bg-white text-neutral-700 border-neutral-900/12 hover:bg-neutral-50'
                  }`}
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>Erase</span>
                </button>
                <button
                  type="button"
                  onClick={handleUndoMask}
                  className="min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1 bg-white text-neutral-700 border border-neutral-900/12 hover:bg-neutral-50 transition-colors"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Undo</span>
                </button>
                <button
                  type="button"
                  onPointerDown={() => setShowOriginal(true)}
                  onPointerUp={() => setShowOriginal(false)}
                  onPointerLeave={() => setShowOriginal(false)}
                  className="min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1 bg-white text-neutral-700 border border-neutral-900/12 hover:bg-neutral-50 transition-colors"
                  title="Hold to compare with original photo"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Before</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="flex flex-col gap-1">
                  <div className="flex justify-between text-neutral-600">
                    <span>Brush size</span>
                    <span className="font-mono tabular-nums">{brushSize}px</span>
                  </div>
                  <input
                    type="range"
                    min="8"
                    max="72"
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    className="studio-slider"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <div className="flex justify-between text-neutral-600">
                    <span>Coverage</span>
                    <span className="font-mono tabular-nums">{Math.round(blendStrength * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0.2"
                    max="1"
                    step="0.05"
                    value={blendStrength}
                    onChange={(e) => setBlendStrength(Number(e.target.value))}
                    className="studio-slider"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={handleClearMask}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-900"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Clear selection</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-700 hover:text-neutral-950"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Change photo</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
