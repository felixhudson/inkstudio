export const FRAME_W = 1920;
export const FRAME_H = 1080;
export const FPS = 60;
export const DURATION_SEC = 28.0;
export const TOTAL_FRAMES = Math.round(DURATION_SEC * FPS); // 1680

/**
 * Pixel-locked center canvas rectangle for `meri_ink.png` (3800x2800 = 1.35714 aspect).
 * Exact center: (960, 540). Size: 964 x 710 (aspect 1.35775, <0.05% error).
 * Leaves 478px on left and right, 185px on top and bottom — clearing even the widest
 * Twin-Right Manga cockpit (404px), Appearance Studio drawer (344px), Photoshop top bars (98px),
 * and Tablet Bottom Dock (152px) with crisp gallery breathing room and ZERO overlaps.
 */
export const CANVAS_RECT = {
  x: 478,
  y: 185,
  w: 964,
  h: 710,
  right: 1442,
  bottom: 895,
  cx: 960,
  cy: 540,
} as const;

export function clamp(v: number, min = 0, max = 1): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function invLerp(a: number, b: number, v: number): number {
  if (Math.abs(b - a) < 1e-9) return v >= b ? 1 : 0;
  return clamp((v - a) / (b - a), 0, 1);
}

/**
 * Exact 1D cubic-bezier evaluation matching CSS cubic-bezier(x1, y1, x2, y2).
 * Uses Newton-Raphson + bisection fallback for frame-accurate deterministic curves.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const sampleX = (u: number) => ((1 - 3 * x2 + 3 * x1) * u + (3 * x2 - 6 * x1)) * u * u + 3 * x1 * u;
  const sampleY = (u: number) => ((1 - 3 * y2 + 3 * y1) * u + (3 * y2 - 6 * y1)) * u * u + 3 * y1 * u;
  const sampleDerivX = (u: number) =>
    3 * (1 - 3 * x2 + 3 * x1) * u * u + 2 * (3 * x2 - 6 * x1) * u + 3 * x1;

  let u = x;
  for (let i = 0; i < 6; i++) {
    const err = sampleX(u) - x;
    if (Math.abs(err) < 1e-6) return sampleY(u);
    const d = sampleDerivX(u);
    if (Math.abs(d) < 1e-6) break;
    u -= err / d;
  }

  let lo = 0;
  let hi = 1;
  u = clamp(u, 0, 1);
  for (let i = 0; i < 16; i++) {
    const cur = sampleX(u);
    if (Math.abs(cur - x) < 1e-6) break;
    if (cur < x) lo = u;
    else hi = u;
    u = 0.5 * (lo + hi);
  }
  return sampleY(u);
}

/** Weighted architectural ease for docks, HUD slides, and masked typography: cubic-bezier(0.16, 1, 0.3, 1) */
export function easeArch(t: number): number {
  return cubicBezier(0.16, 1, 0.3, 1, clamp(t));
}

/** Razor-sharp polarity wipes & structural snaps: cubic-bezier(0.76, 0, 0.24, 1) */
export function easeSnap(t: number): number {
  return cubicBezier(0.76, 0, 0.24, 1, clamp(t));
}

/** Smooth mechanical scrub curve for continuous dials: cubic-bezier(0.37, 0, 0.63, 1) */
export function easeSineInOut(t: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * clamp(t));
}

export function rangeProgress(t: number, start: number, end: number, easeFn: (u: number) => number = (u) => u): number {
  return easeFn(invLerp(start, end, t));
}
