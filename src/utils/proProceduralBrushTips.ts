/**
 * proProceduralBrushTips.ts
 * High-resolution (256x256 & 64x512 ribbon) procedural brush tips for InkStudio's
 * expanded professional artist brush collection:
 * - Portrait & anime-realism painting (Hard Square, Painterly Gouache Flat, Hair Locks,
 *   Dry Hair Sheen, Skin Freckles & Pores, Soft Tapered Liner, Hair Strands)
 * - Fantasy & concept illustration (Silk Embroidery Multi-Line Ribbon, Canopy Leaves,
 *   Bokeh Soft Leaves, Expressive Concept Bristle, Wedge & Chisel, Metallic Impasto)
 * - Dark fantasy & atmospheric FX (Turbulent Dark Smoke & Vapor, Craggy Rock & Bone,
 *   Ash/Ember Spatter, Painterly Cumulus Clouds, Woven Brocade, Optical Luminous Bloom,
 *   Fine Film Stipple Dust)
 * - Traditional sketching & blending (Vine Charcoal, Flat Charcoal Block, Conté Crayon,
 *   Animation Sketch Pencil, Sumi Brush Pen, Tortillon Stump, Gouache Melter, Smoke Smudge,
 *   Palette Knife Smudge)
 */

import {
  HI_TIP_SIZE,
  buildCachedPng,
  buildCachedRectPng,
  clamp01,
  createPrng,
  makeCellularDomeField,
  makePeriodicGrid,
  sampleFieldBilinear,
  samplePeriodic,
  smoothstep,
  writeAlphaPixel,
} from './proceduralBrushTips';

// =============================================================================
// 1. PEN SECTION PRO TIPS
// =============================================================================

/**
 * Soft Tapered Liner (256x256):
 * Silky painted-ink sable nib — dense opaque interior transitioning smoothly
 * with ultra-subtle organic micro-tooth on the outer rim for wispy hair strands,
 * glasses frames, and painterly anime-realism lineart.
 */
export function generateSoftTaperedLinerTip(): string {
  return buildCachedPng('pro:soft-tapered-liner-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x21a01);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * 0.45;
    const ry = size * 0.42;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const nx = dx / rx;
        // Subtle teardrop sable point toward +X
        const taper = 1.0 - Math.max(0, nx) * 0.14;
        const ny = dy / (ry * taper);
        const r = Math.hypot(nx, ny);
        if (r >= 1.0) continue;

        let alpha = 1.0 - smoothstep(0.74, 0.995, r);
        if (r > 0.68) {
          const rim = smoothstep(0.68, 0.98, r);
          const tooth = samplePeriodic(nFine, 64, x * 0.36, y * 0.36);
          alpha *= 1.0 - rim * 0.14 * (1.0 - tooth);
        }
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Sumi Brush Pen / Fude Nib (256x256):
 * Pointed wolf-hair sumi-e ink brush oriented along +X: razor-pointed leading tip,
 * full juicy belly, and subtly split dry-ink heel bristles for expressive calligraphy & comic ink.
 */
export function generateSumiBrushTip(): string {
  return buildCachedPng('pro:sumi-fude-brush-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x21b02);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * 0.46;
    const ry = size * 0.39;

    // 18 bristle striations concentrating dry splits near the heel (nx < -0.15)
    const numStrands = 18;
    const sY = new Float32Array(numStrands);
    const sW = new Float32Array(numStrands);
    const sReach = new Float32Array(numStrands);
    for (let i = 0; i < numStrands; i++) {
      const u = ((i + 0.5) / numStrands) * 2 - 1;
      sY[i] = u * 0.92 + (rand() - 0.5) * 0.06;
      sW[i] = 0.065 + rand() * 0.06;
      sReach[i] = 0.78 + rand() * 0.24;
    }

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const nyBase = dy / ry;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const nx = dx / rx;
        if (nx < -1.04 || nx > 1.02) continue;

        // Teardrop sumi brush profile: pointed tip at +X, fuller rounded belly at x = -0.25
        const profileHalfH =
          nx >= 0
            ? Math.pow(Math.max(0, 1.0 - nx), 0.72) * (0.96 + 0.14 * (1.0 - nx))
            : Math.sqrt(Math.max(0, 1.0 - Math.pow((nx + 0.15) / 0.92, 2))) * 1.04;
        if (profileHalfH <= 0.01) continue;

        const ny = nyBase / profileHalfH;
        const absNy = Math.abs(ny);
        if (absNy >= 1.08) continue;

        const warp = (samplePeriodic(nMed, 32, x * 0.12, y * 0.22) - 0.5) * 0.09;
        const env = 1.0 - smoothstep(0.84 + warp, 1.01 + warp, absNy);

        let alpha = env;
        // Split dry bristles softly at the rear heel (nx < -0.2)
        if (nx < -0.18) {
          const heelFactor = smoothstep(-0.18, -0.88, nx);
          let strand = 0;
          let reach = 0.85;
          for (let i = 0; i < numStrands; i++) {
            const d = Math.abs(nyBase - sY[i]) / sW[i];
            if (d < 1.0) {
              const v = 1.0 - d * d;
              if (v > strand) {
                strand = v;
                reach = sReach[i];
              }
            }
          }
          const heelCut = 1.0 - smoothstep(reach * 0.75, reach * 1.02, -nx);
          const fine = samplePeriodic(nFine, 64, x * 0.22, y * 0.54);
          const splitMask = smoothstep(0.14 + heelFactor * 0.26, 0.56, strand * 0.75 + fine * 0.25);
          alpha = env * (1.0 - heelFactor * 0.85 + heelFactor * 0.85 * splitMask * heelCut);
        }

        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Silk Thread Multi-Line Ribbon Tip (64x512 seamless vertical strip x 3 variants):
 * Inspired by flowing curved parallel gold/silk veil embroidery lines.
 * Maps Y strictly along the RibbonBrushEngine path and X across width, with exact
 * periodic endpoint matching at v=0 and v=1 for seamless continuous embroidery ribbons.
 */
export function generateSilkThreadRibbonTip(variant: number = 0): string {
  const vIdx = ((Math.floor(variant) % 3) + 3) % 3;
  return buildCachedRectPng(`pro:silk-thread-ribbon-v${vIdx}`, 64, 512, (data, width, height) => {
    const rand = createPrng(0x21c03 + vIdx * 0x51a7);
    const nMicro = makePeriodicGrid(64, rand);

    // 5 graceful parallel silk filaments across width (1 prominent hero thread + 4 delicate companion threads)
    const threads = [
      { cx: 0.12, halfW: 0.030, amp: 0.018, freq: 1, phase: 0.4 + vIdx * 1.1, strength: 0.80 },
      { cx: 0.29, halfW: 0.042, amp: 0.022, freq: 2, phase: 1.7 + vIdx * 0.9, strength: 0.96 },
      { cx: 0.49, halfW: 0.052, amp: 0.016, freq: 1, phase: 2.9 + vIdx * 1.4, strength: 1.0 },
      { cx: 0.70, halfW: 0.036, amp: 0.020, freq: 2, phase: 0.9 + vIdx * 1.8, strength: 0.90 },
      { cx: 0.88, halfW: 0.028, amp: 0.016, freq: 1, phase: 4.1 + vIdx * 0.7, strength: 0.76 },
    ];

    for (let y = 0; y < height; y++) {
      const v = y / height;
      const tau = v * Math.PI * 2;
      const seamEnv = Math.sin(v * Math.PI); // 0 at v=0 & v=1 -> exact alignment across tile boundaries
      const row = y * width * 4;

      // Subtle periodic silk-sheen shimmer along thread length
      const shimmer = 0.84 + 0.16 * Math.sin(tau * 2 + vIdx * 1.3);

      for (let x = 0; x < width; x++) {
        const u = (x + 0.5) / width;
        let accum = 0;
        for (let t = 0; t < threads.length; t++) {
          const th = threads[t];
          const center = th.cx + Math.sin(tau * th.freq + th.phase) * th.amp * seamEnv;
          const dist = Math.abs(u - center);
          const localW = th.halfW * (0.86 + 0.24 * Math.sin(tau * (th.freq + 1) + th.phase * 1.7) * seamEnv);
          if (dist < localW * 1.45) {
            const a = (1.0 - smoothstep(localW * 0.42, localW * 1.35, dist)) * th.strength;
            if (a > accum) accum = a;
          }
        }
        if (accum > 0.006) {
          const tooth = 0.88 + 0.12 * samplePeriodic(nMicro, 64, x * 0.5, v * 64);
          writeAlphaPixel(data, row + x * 4, clamp01(accum * shimmer * tooth));
        }
      }
    }
  });
}

/**
 * Hair Strand & Lash Tip (256x256):
 * Expressive 3-strand gossamer hair cluster oriented along +X: 1 crisp primary filament
 * flanked by 2 staggered delicate flyaway companions for instant natural bangs, eyelashes & wisps.
 */
export function generateHairWispTip(): string {
  return buildCachedPng('pro:hair-wisp-256', HI_TIP_SIZE, (data, size) => {
    const half = size * 0.5;
    const strands = [
      { cx: half + 4, cy: half - 4, rx: size * 0.45, ry: size * 0.068, strength: 1.0 },
      { cx: half - 14, cy: half - 62, rx: size * 0.34, ry: size * 0.036, strength: 0.72 },
      { cx: half + 10, cy: half + 68, rx: size * 0.32, ry: size * 0.032, strength: 0.66 },
    ];

    for (let y = 0; y < size; y++) {
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        let accum = 0;
        for (let i = 0; i < strands.length; i++) {
          const s = strands[i];
          const dy = Math.abs(y - s.cy);
          if (dy > s.ry * 1.2) continue;
          const dx = Math.abs(x - s.cx);
          if (dx > s.rx * 1.05) continue;
          const nx = dx / s.rx;
          const ny = dy / (s.ry * Math.max(0.2, 1.0 - nx * 0.65));
          const d = Math.hypot(nx * 0.85, ny);
          if (d < 1.0) {
            const v = (1.0 - smoothstep(0.32, 1.0, d)) * s.strength;
            if (v > accum) accum = v;
          }
        }
        if (accum > 0.004) writeAlphaPixel(data, row + x * 4, accum);
      }
    }
  });
}

// =============================================================================
// 2. SKETCH SECTION PRO TIPS
// =============================================================================

/**
 * Vine Charcoal Wash Tip (256x256):
 * Velvety feathered willow charcoal pad for atmospheric shadows, portrait backgrounds,
 * and soft chiaroscuro tonal blocking.
 */
export function generateVineCharcoalTip(): string {
  return buildCachedPng('pro:vine-charcoal-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x31a01);
    const nCoarse = makePeriodicGrid(16, rand);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const domes = makeCellularDomeField(64, 18, rand);
    const half = size * 0.5;
    const rx = size * 0.45;
    const ry = size * 0.38;
    const invSize = 1 / size;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const warp =
          (samplePeriodic(nCoarse, 16, x * 0.06, y * 0.06) - 0.5) * 0.22 +
          (samplePeriodic(nMed, 32, x * 0.14, y * 0.14) - 0.5) * 0.10;
        const r = Math.hypot(dx / (rx * (1.0 + warp)), dy / (ry * (1.0 + warp)));
        if (r >= 1.0) continue;

        const env = Math.pow(0.5 * (1.0 + Math.cos(r * Math.PI)), 1.18);
        const dome = sampleFieldBilinear(domes, 64, x * invSize, y * invSize);
        const fine = samplePeriodic(nFine, 64, x * 0.36, y * 0.36);
        const dust = dome * 0.44 + fine * 0.38 + rand() * 0.18;
        const tooth = smoothstep(0.14 + r * 0.28, 0.62 + r * 0.22, dust);
        const alpha = env * (0.34 + 0.66 * tooth);
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Flat Charcoal Block Tip (256x256):
 * Snapped compressed square charcoal stick — razor-crisp chisel corner for bold shadows
 * and brows, fractured matte carbon interior, and loose powder flecks along the trailing edge.
 */
export function generateCharcoalBlockTip(): string {
  return buildCachedPng('pro:charcoal-block-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x31b02);
    const nCoarse = makePeriodicGrid(16, rand);
    const nMed = makePeriodicGrid(32, rand);
    const domes = makeCellularDomeField(64, 20, rand);
    const half = size * 0.5;
    const rx = size * 0.45;
    const ry = size * 0.34;
    const invSize = 1 / size;

    const flecks: Array<{ x: number; y: number; r: number; a: number }> = [];
    for (let i = 0; i < 24; i++) {
      flecks.push({
        x: half + (rand() * 2 - 1) * rx * 0.96,
        y: half + ry * (0.88 + rand() * 0.22) * (rand() > 0.25 ? 1 : -1),
        r: 1.2 + rand() * 2.4,
        a: 0.28 + rand() * 0.48,
      });
    }

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const ySign = dy / ry;
      const trail = clamp01((ySign + 0.2) * 0.75);
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const warp =
          (samplePeriodic(nCoarse, 16, x * 0.075, y * 0.075) - 0.5) * (0.06 + trail * 0.12) +
          (samplePeriodic(nMed, 32, x * 0.19, y * 0.19) - 0.5) * 0.06;
        const nx = Math.abs(dx) / (rx * (1.0 + warp));
        const ny = Math.abs(dy) / (ry * (1.0 + warp));
        const d = Math.pow(Math.pow(nx, 6.0) + Math.pow(ny, 6.0), 1 / 6.0);

        let alpha = 0;
        if (d < 1.04) {
          const env = 1.0 - smoothstep(0.88 - trail * 0.14, 1.015, d);
          const dome = sampleFieldBilinear(domes, 64, x * invSize, y * invSize);
          const med = samplePeriodic(nMed, 32, x * 0.28, y * 0.28);
          const fracture = dome * 0.52 + med * 0.34 + rand() * 0.14;
          const cutLow = 0.14 + smoothstep(0.55, 1.0, d) * 0.32 + trail * 0.10;
          const body = smoothstep(cutLow, cutLow + 0.22, fracture);
          const leadCore = (1.0 - trail) * (1.0 - smoothstep(0.76, 0.98, d)) * 0.88;
          alpha = env * Math.max(leadCore, body);
        }

        for (let i = 0; i < flecks.length; i++) {
          const fl = flecks[i];
          const fdx = x - fl.x;
          const fdy = y - fl.y;
          if (Math.abs(fdx) > 5 || Math.abs(fdy) > 5) continue;
          const fd = Math.hypot(fdx, fdy) / fl.r;
          if (fd < 1.0) {
            const fa = (1.0 - smoothstep(0.3, 1.0, fd)) * fl.a;
            if (fa > alpha) alpha = fa;
          }
        }

        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Conté Crayon Tip (256x256):
 * Creamy-dry faceted octagonal wax-mineral drawing crayon with crisp edges and fine chalk grit.
 */
export function generateConteCrayonTip(): string {
  return buildCachedPng('pro:conte-crayon-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x31c03);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const domes = makeCellularDomeField(64, 24, rand);
    const half = size * 0.5;
    const rx = size * 0.44;
    const ry = size * 0.38;
    const invSize = 1 / size;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const warp = (samplePeriodic(nMed, 32, x * 0.12, y * 0.12) - 0.5) * 0.10;
        const nx = Math.abs(dx) / (rx * (1.0 + warp));
        const ny = Math.abs(dy) / (ry * (1.0 + warp));
        const d = Math.pow(Math.pow(nx, 3.8) + Math.pow(ny, 3.8), 1 / 3.8);
        if (d >= 1.03) continue;

        const env = 1.0 - smoothstep(0.78, 1.02, d);
        const dome = sampleFieldBilinear(domes, 64, x * invSize, y * invSize);
        const fine = samplePeriodic(nFine, 64, x * 0.42, y * 0.42);
        const wax = dome * 0.48 + fine * 0.36 + rand() * 0.16;
        const core = (1.0 - smoothstep(0.54, 0.92, d)) * 0.88;
        const tooth = smoothstep(0.14 + d * 0.28, 0.46 + d * 0.24, wax);
        const alpha = env * Math.max(core, tooth);
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Animation Sketch Pencil (Col-Erase style, 256x256):
 * Honed smooth waxy-graphite cone with crisp gesture clarity and fine light-touch paper tooth.
 */
export function generateColErasePencilTip(): string {
  return buildCachedPng('pro:col-erase-pencil-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x31d04);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * 0.44;
    const ry = size * 0.40;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const warp = (samplePeriodic(nMed, 32, x * 0.14, y * 0.14) - 0.5) * 0.09;
        const r = Math.hypot(dx / (rx * (1.0 + warp)), dy / (ry * (1.0 + warp)));
        if (r >= 1.02) continue;

        const env = 1.0 - smoothstep(0.74, 1.01, r);
        const fine = samplePeriodic(nFine, 64, x * 0.48, y * 0.48);
        const grit = 0.72 + 0.22 * fine + 0.06 * rand();
        const rim = r > 0.65 ? smoothstep(0.15, 0.62, fine + (1.0 - r) * 0.9) : 1.0;
        const alpha = env * grit * rim;
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

// =============================================================================
// 3. BRUSH SECTION PRO PAINTERLY TIPS
// =============================================================================

/**
 * Hard Square Block-In Tip (256x256):
 * Sculptural architectural flat rectangle (Craig Mullins / Sinix / Ahmed Aldoori style)
 * for carving bold portrait planes, crisp cast shadows, and geometric metallic facets.
 */
export function generateHardSquareTip(): string {
  return buildCachedPng('pro:hard-square-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x41a01);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * 0.46;
    const ry = size * 0.36;

    for (let y = 0; y < size; y++) {
      const dy = Math.abs(y - half + 0.5);
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = Math.abs(x - half + 0.5);
        const nx = dx / rx;
        const ny = dy / ry;
        // Razor-clean superellipse rectangle (p = 9) with softly anti-aliased bevel corners
        const d = Math.pow(Math.pow(nx, 9.0) + Math.pow(ny, 9.0), 1 / 9.0);
        if (d >= 1.02) continue;

        let alpha = 1.0 - smoothstep(0.935, 1.012, d);
        // Subtle organic painterly rim tooth so strokes never feel cold/vector-sterile
        if (d > 0.86) {
          const micro = samplePeriodic(nFine, 64, x * 0.35, y * 0.35);
          alpha *= 0.90 + 0.10 * micro;
        }
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Painterly Gouache Flat Tip (256x256):
 * Overlapping translucent-to-opaque flat synthetic taklon brush head oriented along +X
 * (inspired by Guweiz / Ruan Jia / CSP Opaque Watercolor square painterly fabric folds).
 */
export function generatePainterlyGouacheFlatTip(): string {
  return buildCachedPng('pro:painterly-gouache-flat-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x41b02);
    const nCoarse = makePeriodicGrid(16, rand);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * 0.45;
    const ry = size * 0.39;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const warp =
          (samplePeriodic(nCoarse, 16, x * 0.055, y * 0.055) - 0.5) * 0.055 +
          (samplePeriodic(nMed, 32, x * 0.14, y * 0.14) - 0.5) * 0.03;
        const nx = Math.abs(dx) / (rx * (1.0 + warp));
        const ny = Math.abs(dy) / (ry * (1.0 + warp));
        const d = Math.pow(Math.pow(nx, 4.4) + Math.pow(ny, 4.4), 1 / 4.4);
        if (d >= 1.03) continue;

        const env = 1.0 - smoothstep(0.84, 1.015, d);
        // Subtle fine synthetic-bristle longitudinal flow + slight gouache edge load
        const streak = samplePeriodic(nFine, 64, x * 0.10, y * 0.44);
        const edgeLoad = 0.90 + 0.10 * smoothstep(0.50, 0.92, d);
        const body = (0.86 + 0.14 * streak) * edgeLoad;
        const alpha = clamp01(env * body);
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Hard Round Pressure Painter / Tapered Painterly Oval (256x256):
 * Classic pro digital-painting workhorse oval with lush solid core, buttery cosine rim,
 * and whisper-subtle organic perimeter variation.
 */
export function generatePainterlyOvalTip(): string {
  return buildCachedPng('pro:painterly-oval-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x41c03);
    const nMed = makePeriodicGrid(32, rand);
    const half = size * 0.5;
    const rx = size * 0.46;
    const ry = size * 0.41;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const warp = (samplePeriodic(nMed, 32, x * 0.075, y * 0.075) - 0.5) * 0.04;
        const r = Math.hypot(dx / (rx * (1.0 + warp)), dy / (ry * (1.0 + warp)));
        if (r >= 1.0) continue;

        let alpha = 1.0;
        if (r > 0.72) {
          const t = (r - 0.72) / 0.28;
          alpha = 0.5 * (1.0 + Math.cos(t * Math.PI));
        }
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Silky Hair & Fur Locks Tip (256x256):
 * Directional multi-strand tapered sable lock head oriented along +X: dense lustrous core
 * tufts flanked by delicate separated hair wisps for painting bangs, locks & fur in one sweep.
 */
export function generateHairLocksTip(): string {
  return buildCachedPng('pro:silky-hair-locks-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x41d04);
    const half = size * 0.5;
    const rx = size * 0.46;
    const ry = size * 0.41;

    interface LockStrand {
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      strength: number;
    }
    const strands: LockStrand[] = [];
    // 16 deliberately separated silky lock clumps with crisp airy channels between filaments
    const anchors = [
      -0.94, -0.82, -0.68, -0.56, -0.42, -0.30, -0.17, -0.05,
       0.07,  0.19,  0.32,  0.44,  0.58,  0.71,  0.84,  0.95,
    ];
    for (let i = 0; i < anchors.length; i++) {
      const u = anchors[i] + (rand() - 0.5) * 0.025;
      const absU = Math.abs(u);
      const arch = Math.sqrt(Math.max(0.20, 1.0 - absU * absU * 0.68));
      const isCore = absU < 0.40;
      const isWisp = i === 0 || i === 3 || i === 7 || i === 11 || i === 15;
      strands.push({
        cx: half + (rand() - 0.5) * rx * 0.22,
        cy: half + u * ry * 0.96,
        rx: rx * (0.64 + rand() * 0.34) * arch,
        ry: isWisp ? 2.2 + rand() * 1.8 : isCore ? 4.4 + rand() * 3.0 : 3.0 + rand() * 2.4,
        strength: isWisp ? 0.65 + rand() * 0.30 : 0.86 + rand() * 0.14,
      });
    }

    for (let y = 0; y < size; y++) {
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        let accum = 0;
        for (let i = 0; i < strands.length; i++) {
          const st = strands[i];
          const dy = Math.abs(y - st.cy);
          if (dy > st.ry * 1.15) continue;
          const dx = Math.abs(x - st.cx);
          if (dx > st.rx * 1.05) continue;
          const nx = dx / st.rx;
          const ny = dy / (st.ry * Math.max(0.28, 1.0 - nx * 0.55));
          const crossEnv = 1.0 - smoothstep(0.32, 1.0, ny);
          const alongEnv = 1.0 - smoothstep(0.28, 1.0, nx);
          const v = crossEnv * alongEnv * st.strength;
          if (v > accum) accum = v;
        }
        if (accum > 0.005) writeAlphaPixel(data, row + x * 4, accum);
      }
    }
  });
}

/**
 * Dry-Brush Hair Sheen Tip (256x256):
 * Broad flat dry-bristle highlighter oriented along +X with crisp irregular parallel
 * hair-fiber bands and airy gaps — glides across hair crowns & silk for instant specular sheen.
 */
export function generateDryHairSheenTip(): string {
  return buildCachedPng('pro:dry-hair-sheen-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x41e05);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * 0.44;
    const ry = size * 0.44;

    interface Band {
      cy: number;
      ry: number;
      rx: number;
      cx: number;
      str: number;
    }
    const bands: Band[] = [];
    // 11 bold separated dry-sheen hair-fiber bands with clear negative-space channels
    const bandAnchors = [-0.90, -0.72, -0.54, -0.35, -0.18, 0.0, 0.19, 0.37, 0.56, 0.74, 0.91];
    for (let i = 0; i < bandAnchors.length; i++) {
      const posU = bandAnchors[i] + (rand() - 0.5) * 0.04;
      const isWide = i === 2 || i === 5 || i === 8;
      bands.push({
        cx: half + (rand() - 0.5) * 28,
        cy: half + posU * ry * 0.96,
        rx: rx * (0.66 + rand() * 0.32) * (1.0 - Math.abs(posU) * 0.18),
        ry: isWide ? 6.2 + rand() * 3.4 : 2.8 + rand() * 2.6,
        str: isWide ? 0.92 + rand() * 0.08 : 0.68 + rand() * 0.28,
      });
    }

    for (let y = 0; y < size; y++) {
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        let accum = 0;
        for (let i = 0; i < bands.length; i++) {
          const b = bands[i];
          const dy = Math.abs(y - b.cy);
          if (dy > b.ry * 1.15) continue;
          const dx = Math.abs(x - b.cx);
          if (dx > b.rx * 1.05) continue;
          const nx = dx / b.rx;
          const ny = dy / b.ry;
          const v = (1.0 - smoothstep(0.25, 1.0, nx)) * (1.0 - smoothstep(0.45, 1.0, ny)) * b.str;
          if (v > accum) accum = v;
        }
        if (accum > 0.008) {
          const tooth = 0.72 + 0.28 * samplePeriodic(nFine, 64, x * 0.20, y * 0.62);
          writeAlphaPixel(data, row + x * 4, clamp01(accum * tooth));
        }
      }
    }
  });
}

/**
 * Expressive Concept Bristle Multi-Tip (256x256 x 4 variants):
 * Energetic fractured hog-bristle flat daubs oriented along +X (Greg Rutkowski / MTG concept art
 * cloak & sky oil brushwork) with bold varied tuft clusters and organic ragged edges.
 */
export function generateConceptBristleSubTip(variant: number = 0): string {
  const vIdx = ((Math.floor(variant) % 4) + 4) % 4;
  return buildCachedPng(`pro:concept-bristle-256-v${vIdx}`, HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x41f06 + vIdx * 0x62d9);
    const nCoarse = makePeriodicGrid(16, rand);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * (0.43 + (vIdx % 2) * 0.025);
    const ry = size * (0.35 + ((vIdx + 1) % 2) * 0.03);

    const numTufts = 26;
    const tY = new Float32Array(numTufts);
    const tW = new Float32Array(numTufts);
    const tStr = new Float32Array(numTufts);
    const tReach = new Float32Array(numTufts);
    for (let i = 0; i < numTufts; i++) {
      const u = ((i + 0.5) / numTufts) * 2 - 1;
      tY[i] = half + u * ry * 0.96 + (rand() - 0.5) * 6.5;
      tW[i] = 3.8 + rand() * 6.2;
      tStr[i] = 0.56 + rand() * 0.44;
      tReach[i] = 0.72 + rand() * 0.30;
    }

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const warp =
          (samplePeriodic(nCoarse, 16, x * 0.065, y * 0.065) - 0.5) * 0.18 +
          (samplePeriodic(nMed, 32, x * 0.16, y * 0.16) - 0.5) * 0.08;
        const nx = Math.abs(dx) / (rx * (1.0 + warp));
        const ny = Math.abs(dy) / (ry * (1.0 + warp * 0.9));
        const d = Math.pow(Math.pow(nx, 3.4) + Math.pow(ny, 3.4), 1 / 3.4);
        if (d >= 1.06) continue;

        let tuft = 0;
        let reach = 0.88;
        for (let i = 0; i < numTufts; i++) {
          const distY = Math.abs(y - tY[i]) / tW[i];
          if (distY < 1.0) {
            const v = (1.0 - distY * distY) * tStr[i];
            if (v > tuft) {
              tuft = v;
              reach = tReach[i];
            }
          }
        }

        const grain = samplePeriodic(nFine, 64, x * 0.18, y * 0.52);
        const edgeMask = 1.0 - smoothstep(reach * 0.72, reach * 1.04, d);
        const dryPocket = smoothstep(0.18 + d * 0.24, 0.62, tuft * 0.72 + grain * 0.28);
        const alpha = edgeMask * (0.28 + 0.72 * dryPocket);
        if (alpha > 0.005) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Wedge & Chisel Painter Tip (256x256):
 * Asymmetric beveled wedge oriented along +X: razor-crisp architectural edge on top/front
 * tapering smoothly into a softly feathered painterly gouache heel on bottom/back for effortless
 * lost-and-found edges in a single stroke.
 */
export function generateWedgeChiselTip(): string {
  return buildCachedPng('pro:wedge-chisel-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x42007);
    const nCoarse = makePeriodicGrid(16, rand);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * 0.45;
    const ry = size * 0.38;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const yNorm = dy / ry; // -1 = crisp wedge apex, +1 = soft feathered heel
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const xNorm = dx / rx;
        // Diagonal sharpness axis: top-front (xNorm - yNorm > 0) is razor crisp, bottom-back fades soft
        const softness = clamp01((yNorm - xNorm * 0.45 + 0.65) * 0.58);
        const warp = (samplePeriodic(nCoarse, 16, x * 0.06, y * 0.06) - 0.5) * (0.04 + softness * 0.14);

        // Angled bevel wedge silhouette
        const widthAtY = 1.0 - Math.max(0, -yNorm) * 0.18;
        const nx = Math.abs(dx) / (rx * widthAtY * (1.0 + warp));
        const ny = Math.abs(dy) / (ry * (1.0 + warp));
        const d = Math.pow(Math.pow(nx, 4.2) + Math.pow(ny, 4.2), 1 / 4.2);
        if (d >= 1.04) continue;

        const edgeStart = 0.92 - softness * 0.52;
        const edgeEnd = 1.008 + softness * 0.02;
        const env = 1.0 - smoothstep(edgeStart, edgeEnd, d);
        const fine = samplePeriodic(nFine, 64, x * 0.24, y * 0.34);
        const alpha = env * (1.0 - softness * 0.35 * (1.0 - fine));
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Soft Watercolor Wash Mop Tip (256x256):
 * Organic translucent watercolor puddle with gentle perimeter undulation and subtly
 * richer outer pigment ring (pairs naturally with wetEdge and cold-press watercolor paper).
 */
export function generateWatercolorWashTip(): string {
  return buildCachedPng('pro:watercolor-wash-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x42108);
    const nCoarse = makePeriodicGrid(16, rand);
    const nMed = makePeriodicGrid(32, rand);
    const half = size * 0.5;
    const rad = size * 0.45;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const warp =
          (samplePeriodic(nCoarse, 16, x * 0.055, y * 0.055) - 0.5) * 0.22 +
          (samplePeriodic(nMed, 32, x * 0.13, y * 0.13) - 0.5) * 0.10;
        const r = Math.hypot(dx, dy) / (rad * (1.0 + warp));
        if (r >= 1.02) continue;

        const env = 1.0 - smoothstep(0.68, 1.01, r);
        // Slightly lighter watery center with subtle pigment settling near rim (0.72..0.92)
        const rimPool = 0.78 + 0.22 * Math.exp(-Math.pow((r - 0.78) * 5.2, 2));
        const bloom = 0.88 + 0.12 * samplePeriodic(nMed, 32, x * 0.16, y * 0.16);
        const alpha = clamp01(env * rimPool * bloom);
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Metallic & Gold Impasto Glint Tip (256x256):
 * Crisp high-contrast faceted oval-lozenge with hammered micro-facet texture inside
 * a clean architectural rim for hammered gold coins, bronze cuffs, chrome & eye catchlights.
 */
export function generateMetallicGlintTip(): string {
  return buildCachedPng('pro:metallic-glint-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x42209);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * 0.46;
    const ry = size * 0.34;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const nx = Math.abs(dx) / rx;
        const ny = Math.abs(dy) / ry;
        const d = Math.pow(Math.pow(nx, 3.2) + Math.pow(ny, 3.2), 1 / 3.2);
        if (d >= 1.02) continue;

        const env = 1.0 - smoothstep(0.90, 1.01, d);
        // Subtle anisotropic brushed-metal micro sheen
        const brushSheen = 0.86 + 0.14 * samplePeriodic(nFine, 64, x * 0.14, y * 0.55);
        const hammer = 0.92 + 0.08 * samplePeriodic(nMed, 32, x * 0.20, y * 0.20);
        const alpha = clamp01(env * brushSheen * hammer);
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

// =============================================================================
// 4. BLEND SECTION PRO PURE-SMEAR TIPS
// =============================================================================

/**
 * Charcoal Blending Stump / Tortillon Tip (256x256):
 * Tapered rolled-paper stump pad oriented along +X with soft porous paper-felt fibers
 * that rub charcoal & graphite into velvety shadows without destroying tooth.
 */
export function generateBlendTortillonTip(): string {
  return buildCachedPng('pro:blend-tortillon-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x51a01);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const domes = makeCellularDomeField(64, 22, rand);
    const half = size * 0.5;
    const rx = size * 0.45;
    const ry = size * 0.38;
    const invSize = 1 / size;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const nx = dx / rx;
        const cone = 1.0 - Math.max(0, nx) * 0.28;
        const ny = dy / (ry * cone);
        const r = Math.hypot(nx, ny);
        if (r >= 1.02) continue;

        const env = Math.pow(1.0 - smoothstep(0.20, 1.01, r), 1.15);
        const dome = sampleFieldBilinear(domes, 64, x * invSize, y * invSize);
        const felt = samplePeriodic(nMed, 32, x * 0.10, y * 0.28) * 0.45 + samplePeriodic(nFine, 64, x * 0.38, y * 0.38) * 0.25 + dome * 0.30;
        const alpha = env * (0.52 + 0.48 * smoothstep(0.18, 0.72, felt));
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Painterly Gouache Melter Pad Tip (256x256):
 * Feathered flat rectangular gouache softening pad oriented along +X — melts hard edges
 * into silky anime-realism & painterly gradients while preserving directional brushwork.
 */
export function generateBlendGouachePadTip(): string {
  return buildCachedPng('pro:blend-gouache-pad-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x51b02);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * 0.45;
    const ry = size * 0.39;

    for (let y = 0; y < size; y++) {
      const dy = Math.abs(y - half + 0.5);
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = Math.abs(x - half + 0.5);
        const nx = dx / rx;
        const ny = dy / ry;
        const d = Math.pow(Math.pow(nx, 3.0) + Math.pow(ny, 3.0), 1 / 3.0);
        if (d >= 1.02) continue;

        const env = Math.pow(1.0 - smoothstep(0.28, 1.01, d), 1.08);
        const streak = 0.82 + 0.18 * samplePeriodic(nFine, 64, x * 0.12, y * 0.42);
        const alpha = env * streak;
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Atmospheric Mist & Smoke Smudge Tip (256x256):
 * Turbulent multi-lobed wispy cloud head that pulls existing paint into ghostly
 * drifting smoke tendrils, vapor, and cinematic atmospheric haze.
 */
export function generateBlendSmokeWispTip(): string {
  return buildCachedPng('pro:blend-smoke-wisp-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x51c03);
    const nCoarse = makePeriodicGrid(16, rand);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rad = size * 0.46;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const r = Math.hypot(dx, dy) / rad;
        if (r >= 1.02) continue;

        const env = Math.pow(0.5 * (1.0 + Math.cos(Math.min(1, r) * Math.PI)), 1.35);
        // Domain-warped fluid curl for natural wispy smoke eddies
        const wx = (samplePeriodic(nCoarse, 16, x * 0.045, y * 0.045) - 0.5) * 44;
        const wy = (samplePeriodic(nCoarse, 16, x * 0.045 + 7.2, y * 0.045 + 3.9) - 0.5) * 44;
        const curl1 = samplePeriodic(nMed, 32, (x + wx) * 0.09, (y + wy) * 0.09);
        const curl2 = samplePeriodic(nFine, 64, (x - wy * 0.5) * 0.18, (y + wx * 0.5) * 0.18);
        const wisp = smoothstep(0.24, 0.78, curl1 * 0.65 + curl2 * 0.35);
        const alpha = env * (0.18 + 0.82 * wisp);
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Palette Knife Smudge Blade Tip (256x256):
 * Asymmetric thin painting-knife scraper oriented along +X: crisp straight edge on top
 * with smooth feathered trail below for razor-clean sculptural paint pulling.
 */
export function generateBlendKnifeSmearTip(): string {
  return buildCachedPng('pro:blend-knife-smear-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x51d04);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * 0.46;
    const ry = size * 0.34;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const ySigned = dy / ry; // -1 = crisp knife blade edge, +1 = soft feathered smear trail
      const trail = clamp01((ySigned + 0.35) / 1.35);
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = Math.abs(x - half + 0.5);
        const nx = dx / rx;
        const ny = Math.abs(ySigned);
        const d = Math.pow(Math.pow(nx, 5.0) + Math.pow(ny, 5.0), 1 / 5.0);
        if (d >= 1.02) continue;

        const envX = 1.0 - smoothstep(0.76, 1.01, nx);
        const envTop = smoothstep(-1.01, -0.84, ySigned);
        const envBot = 1.0 - smoothstep(0.10, 1.01, ySigned);
        const micro = 0.90 + 0.10 * samplePeriodic(nFine, 64, x * 0.14, y * 0.48);
        const alpha = envX * envTop * envBot * (1.0 - trail * 0.25) * micro;
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

// =============================================================================
// 5. TEXTURE & FX SECTION PRO TIPS (FOLIAGE, FRECKLES, SMOKE, ROCK, EMBER, CLOUDS, GLOW)
// =============================================================================

/** Helper: evaluates a single sculpted botanical leaf silhouette in local coords. */
function evalLeafShape(
  px: number,
  py: number,
  cx: number,
  cy: number,
  len: number,
  halfW: number,
  angleRad: number,
  bend: number,
  sharpness: number
): number {
  const dx = px - cx;
  const dy = py - cy;
  const c = Math.cos(-angleRad);
  const s = Math.sin(-angleRad);
  const lx = (dx * c - dy * s) / len; // [-1, 1] along leaf spine
  if (lx < -1.04 || lx > 1.04) return 0;
  const bendOffset = bend * (1.0 - lx * lx);
  const ly = (dx * s + dy * c) / halfW - bendOffset;

  // Botanical pointed almond contour: fuller near base (-0.25), pointed at tip (+1)
  const u = (lx + 1.0) * 0.5; // 0 = base, 1 = tip
  const profile = Math.pow(Math.max(0, Math.sin(u * Math.PI)), 0.78) * (1.16 - 0.34 * u);
  if (profile <= 0.005) return 0;
  const dist = Math.abs(ly) / profile;
  if (dist >= 1.08) return 0;

  // Subtle central midrib variation for painted leaf dimensionality
  const midrib = 0.92 + 0.08 * Math.exp(-ly * ly * 22);
  const edge = 1.0 - smoothstep(sharpness, 1.04, dist);
  return edge * midrib;
}

/**
 * Painterly Canopy Leaves Multi-Tip (256x256 x 4 botanical variants):
 * Hand-painted organic forest leaves & twin/triple sprigs for rich fantasy foliage.
 */
export function generatePainterlyLeafSubTip(variant: number = 0): string {
  const vIdx = ((Math.floor(variant) % 4) + 4) % 4;
  return buildCachedPng(`pro:painterly-leaf-256-v${vIdx}`, HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x61a01 + vIdx * 0x4711);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;

    const specs: Array<Array<{ cx: number; cy: number; len: number; hw: number; ang: number; bend: number; str: number }>> = [
      // v0: Sculpted rainforest broadleaf
      [{ cx: half, cy: half, len: size * 0.43, hw: size * 0.19, ang: -0.22, bend: 0.18, str: 1.0 }],
      // v1: Graceful twin-leaf branchlet
      [
        { cx: half - 22, cy: half - 26, len: size * 0.34, hw: size * 0.14, ang: -0.62, bend: 0.14, str: 0.96 },
        { cx: half + 26, cy: half + 24, len: size * 0.36, hw: size * 0.15, ang: 0.38, bend: -0.16, str: 1.0 },
      ],
      // v2: Broad angled sunlit diamond leaf
      [{ cx: half, cy: half, len: size * 0.41, hw: size * 0.23, ang: 0.18, bend: -0.14, str: 1.0 }],
      // v3: Lush triple-leaf canopy cluster
      [
        { cx: half, cy: half - 40, len: size * 0.28, hw: size * 0.13, ang: -1.25, bend: 0.10, str: 0.94 },
        { cx: half - 42, cy: half + 24, len: size * 0.30, hw: size * 0.13, ang: -2.45, bend: -0.12, str: 0.88 },
        { cx: half + 40, cy: half + 22, len: size * 0.31, hw: size * 0.14, ang: 0.45, bend: 0.12, str: 1.0 },
      ],
    ];
    const leaves = specs[vIdx];

    for (let y = 0; y < size; y++) {
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const wx = (samplePeriodic(nMed, 32, x * 0.08, y * 0.08) - 0.5) * 4.5;
        const wy = (samplePeriodic(nMed, 32, x * 0.08 + 5.1, y * 0.08 + 2.3) - 0.5) * 4.5;
        let accum = 0;
        for (let i = 0; i < leaves.length; i++) {
          const lf = leaves[i];
          const v = evalLeafShape(x + wx, y + wy, lf.cx, lf.cy, lf.len, lf.hw, lf.ang, lf.bend, 0.80) * lf.str;
          if (v > accum) accum = v;
        }
        if (accum > 0.006) {
          const brushTooth = 0.84 + 0.16 * samplePeriodic(nFine, 64, x * 0.22, y * 0.22);
          writeAlphaPixel(data, row + x * 4, clamp01(accum * brushTooth));
        }
      }
    }
  });
}

/**
 * Bokeh Soft Foreground Leaves Multi-Tip (256x256 x 3 variants):
 * Softly defocused optical depth-of-field leaves for cinematic foreground framing & drifting petals.
 */
export function generateBokehLeafSubTip(variant: number = 0): string {
  const vIdx = ((Math.floor(variant) % 3) + 3) % 3;
  return buildCachedPng(`pro:bokeh-leaf-256-v${vIdx}`, HI_TIP_SIZE, (data, size) => {
    const half = size * 0.5;
    const cfg = [
      { len: size * 0.42, hw: size * 0.22, ang: -0.30, bend: 0.16 },
      { len: size * 0.44, hw: size * 0.16, ang: 0.42, bend: -0.20 },
      { len: size * 0.38, hw: size * 0.25, ang: 0.05, bend: 0.10 },
    ][vIdx];

    for (let y = 0; y < size; y++) {
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        // Wide soft optical defocus (sharpness = 0.18 -> lush dreamy depth-of-field blur)
        const v = evalLeafShape(x, y, half, half, cfg.len, cfg.hw, cfg.ang, cfg.bend, 0.16);
        if (v > 0.004) {
          writeAlphaPixel(data, row + x * 4, Math.pow(v, 1.18));
        }
      }
    }
  });
}

/**
 * Skin Freckles & Pores Multi-Tip (256x256 x 4 organic micro-constellations):
 * Realistic non-repeating irregular freckle clusters & portrait skin pores (zero grid artifacts).
 */
export function generateSkinFrecklesSubTip(variant: number = 0): string {
  const vIdx = ((Math.floor(variant) % 4) + 4) % 4;
  return buildCachedPng(`pro:skin-freckles-256-v${vIdx}`, HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x61c03 + vIdx * 0x893b);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;

    interface Freckle {
      x: number;
      y: number;
      rx: number;
      ry: number;
      cos: number;
      sin: number;
      a: number;
    }
    const spots: Freckle[] = [];
    const count = 24 + (vIdx % 2) * 6;
    for (let i = 0; i < count; i++) {
      const ang = rand() * Math.PI * 2;
      // Organic radial spread denser near center, airy sparse edges
      const rad = Math.pow(rand(), 0.70) * (size * 0.43);
      // Calibrated 4.2..11px at 256px tip so 64px strokes render crisp natural freckles & pores
      const baseR = 4.2 + Math.pow(rand(), 1.65) * 6.8;
      const rot = rand() * Math.PI;
      spots.push({
        x: half + Math.cos(ang) * rad,
        y: half + Math.sin(ang) * rad,
        rx: baseR * (0.78 + rand() * 0.44),
        ry: baseR * (0.78 + rand() * 0.44),
        cos: Math.cos(rot),
        sin: Math.sin(rot),
        a: (0.52 + rand() * 0.48) * (1.0 - (rad / (size * 0.48)) * 0.28),
      });
    }

    for (let y = 0; y < size; y++) {
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        let accum = 0;
        for (let i = 0; i < spots.length; i++) {
          const sp = spots[i];
          const dx = x - sp.x;
          const dy = y - sp.y;
          if (Math.abs(dx) > 16 || Math.abs(dy) > 16) continue;
          const lx = (dx * sp.cos + dy * sp.sin) / sp.rx;
          const ly = (-dx * sp.sin + dy * sp.cos) / sp.ry;
          const d = Math.hypot(lx, ly);
          if (d < 1.08) {
            const wobble = (samplePeriodic(nFine, 64, x * 0.45, y * 0.45) - 0.5) * 0.22;
            const v = (1.0 - smoothstep(0.36 + wobble, 1.02 + wobble, d)) * sp.a;
            if (v > accum) accum = v;
          }
        }
        if (accum > 0.005) writeAlphaPixel(data, row + x * 4, accum);
      }
    }
  });
}

/**
 * Dark Smoke & Vapor Tendril Multi-Tip (256x256 x 4 domain-warped turbulent plumes):
 * Inspired by MTG dark fantasy swirling necrotic smoke & glowing lantern vapor.
 */
export function generateSmokeTendrilSubTip(variant: number = 0): string {
  const vIdx = ((Math.floor(variant) % 4) + 4) % 4;
  return buildCachedPng(`pro:smoke-tendril-256-v${vIdx}`, HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x61d04 + vIdx * 0x7a1f);
    const nWarp = makePeriodicGrid(16, rand);
    const nCoarse = makePeriodicGrid(16, rand);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rx = size * (0.46 - (vIdx % 2) * 0.03);
    const ry = size * (0.37 + (vIdx % 2) * 0.05);

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        // Double domain warp produces authentic fluid curling smoke ribbons
        const w1x = (samplePeriodic(nWarp, 16, x * 0.038 + vIdx * 2.1, y * 0.038) - 0.5) * 58;
        const w1y = (samplePeriodic(nWarp, 16, x * 0.038 + 5.7, y * 0.038 + vIdx * 3.3) - 0.5) * 58;
        const px = x + w1x;
        const py = y + w1y;

        const r = Math.hypot((dx + w1x * 0.35) / rx, (dy + w1y * 0.35) / ry);
        if (r >= 1.05) continue;

        const env = Math.pow(0.5 * (1.0 + Math.cos(Math.min(1, r) * Math.PI)), 1.30);
        const f1 = samplePeriodic(nCoarse, 16, px * 0.055, py * 0.055);
        const f2 = samplePeriodic(nMed, 32, px * 0.12, py * 0.12);
        const f3 = samplePeriodic(nFine, 64, px * 0.25, py * 0.25);
        // Ridged billow creates curling translucent smoke tendrils with dark lacy hollows
        const fbm = f1 * 0.50 + f2 * 0.32 + f3 * 0.18;
        const wisp = smoothstep(0.28 + r * 0.16, 0.78, fbm);
        const alpha = env * wisp;
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Wispy Smoke Dual Brush Erosion Mask (256x256):
 * Secondary modulation tip for Dark Smoke & Vapor — breaks continuous strokes into
 * organic billowing eddies and ghost-like tendrils.
 */
export function generateSmokeDualMaskTip(): string {
  return buildCachedPng('pro:smoke-dual-mask-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x61d99);
    const nCoarse = makePeriodicGrid(16, rand);
    const nMed = makePeriodicGrid(32, rand);
    const half = size * 0.5;
    const rad = size * 0.48;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const r = Math.hypot(dx, dy) / rad;
        if (r >= 1.0) continue;

        const env = 1.0 - smoothstep(0.58, 1.0, r);
        const wx = (samplePeriodic(nCoarse, 16, x * 0.05, y * 0.05) - 0.5) * 32;
        const wy = (samplePeriodic(nCoarse, 16, x * 0.05 + 4.3, y * 0.05 + 8.1) - 0.5) * 32;
        const cloud = samplePeriodic(nMed, 32, (x + wx) * 0.11, (y + wy) * 0.11);
        const mask = 0.25 + 0.75 * smoothstep(0.20, 0.76, cloud);
        const alpha = env * mask;
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Craggy Rock & Weathered Bone Multi-Tip (256x256 x 4 angular fractured variants):
 * Inspired by MTG skull pauldrons, jagged mountain cliffs, ancient stone & hammered rusted metal.
 */
export function generateCraggyRockSubTip(variant: number = 0): string {
  const vIdx = ((Math.floor(variant) % 4) + 4) % 4;
  return buildCachedPng(`pro:craggy-rock-256-v${vIdx}`, HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x61e05 + vIdx * 0x5c3d);
    const nCoarse = makePeriodicGrid(16, rand);
    const nMed = makePeriodicGrid(32, rand);
    const nFine = makePeriodicGrid(64, rand);
    const domes = makeCellularDomeField(64, 16 + vIdx * 3, rand);
    const half = size * 0.5;
    const rx = size * (0.44 - (vIdx % 2) * 0.03);
    const ry = size * (0.37 + ((vIdx + 1) % 2) * 0.04);
    const invSize = 1 / size;

    // 5 angular mineral shards composed per variant to eliminate any circular feel
    const shards: Array<{ x: number; y: number; rx: number; ry: number; cos: number; sin: number; w: number }> = [];
    for (let i = 0; i < 5; i++) {
      const th = (i / 5) * Math.PI * 2 + rand() * 0.8;
      const dist = (0.08 + rand() * 0.30) * rx;
      const rot = rand() * Math.PI;
      shards.push({
        x: half + Math.cos(th) * dist,
        y: half + Math.sin(th) * dist * 0.85,
        rx: rx * (0.38 + rand() * 0.30),
        ry: ry * (0.32 + rand() * 0.28),
        cos: Math.cos(rot),
        sin: Math.sin(rot),
        w: 0.74 + rand() * 0.26,
      });
    }

    for (let y = 0; y < size; y++) {
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        let shape = 0;
        for (let i = 0; i < shards.length; i++) {
          const sh = shards[i];
          const dx = x - sh.x;
          const dy = y - sh.y;
          const lx = Math.abs(dx * sh.cos + dy * sh.sin) / sh.rx;
          const ly = Math.abs(-dx * sh.sin + dy * sh.cos) / sh.ry;
          // Angular faceted diamond-box rock shard (superellipse p = 1.65)
          const d = Math.pow(Math.pow(lx, 1.65) + Math.pow(ly, 1.65), 1 / 1.65);
          if (d < 1.05) {
            const v = (1.0 - smoothstep(0.62, 1.03, d)) * sh.w;
            if (v > shape) shape = v;
          }
        }
        if (shape <= 0.01) continue;

        const dome = sampleFieldBilinear(domes, 64, x * invSize, y * invSize);
        const ridge = 1.0 - Math.abs(samplePeriodic(nCoarse, 16, x * 0.085, y * 0.085) * 2.0 - 1.0);
        const grit = samplePeriodic(nMed, 32, x * 0.22, y * 0.22) * 0.55 + samplePeriodic(nFine, 64, x * 0.45, y * 0.45) * 0.45;
        const crag = dome * 0.42 + ridge * 0.32 + grit * 0.26;
        const cut = 0.22 + (1.0 - shape) * 0.42;
        const alpha = shape * smoothstep(cut, cut + 0.18, crag);
        if (alpha > 0.005) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Ash, Embers & Ink Spatter Multi-Tip (256x256 x 4 organic splatter constellations):
 * Dynamic teardrop ink drops, glowing fire embers, and crisp irregular ash specks.
 */
export function generateEmberSpatterSubTip(variant: number = 0): string {
  const vIdx = ((Math.floor(variant) % 4) + 4) % 4;
  return buildCachedPng(`pro:ember-spatter-256-v${vIdx}`, HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x61f06 + vIdx * 0x91e7);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;

    interface Drop {
      x: number;
      y: number;
      rx: number;
      ry: number;
      cos: number;
      sin: number;
      a: number;
    }
    const drops: Drop[] = [];
    // 4 primary elongated splash drops + 24 varied ash/ember sparks
    for (let i = 0; i < 28; i++) {
      const isHero = i < 4;
      const th = rand() * Math.PI * 2;
      const dist = isHero ? (0.06 + rand() * 0.24) * size : (0.10 + Math.pow(rand(), 0.72) * 0.36) * size;
      const r = isHero ? 5.5 + rand() * 7.5 : 1.3 + Math.pow(rand(), 1.7) * 4.2;
      const stretch = isHero ? 1.35 + rand() * 0.85 : 0.9 + rand() * 0.65;
      const rot = th + (rand() - 0.5) * 0.6;
      drops.push({
        x: half + Math.cos(th) * dist,
        y: half + Math.sin(th) * dist,
        rx: r * stretch,
        ry: r,
        cos: Math.cos(rot),
        sin: Math.sin(rot),
        a: isHero ? 0.88 + rand() * 0.12 : 0.45 + rand() * 0.55,
      });
    }

    for (let y = 0; y < size; y++) {
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        let accum = 0;
        for (let i = 0; i < drops.length; i++) {
          const dr = drops[i];
          const dx = x - dr.x;
          const dy = y - dr.y;
          const bound = dr.rx * 1.2 + 2;
          if (Math.abs(dx) > bound || Math.abs(dy) > bound) continue;
          const lx = (dx * dr.cos + dy * dr.sin) / dr.rx;
          const ly = (-dx * dr.sin + dy * dr.cos) / dr.ry;
          const d = Math.hypot(lx, ly);
          if (d < 1.06) {
            const jagged = (samplePeriodic(nFine, 64, x * 0.35, y * 0.35) - 0.5) * 0.20;
            const v = (1.0 - smoothstep(0.68 + jagged, 1.02 + jagged, d)) * dr.a;
            if (v > accum) accum = v;
          }
        }
        if (accum > 0.005) writeAlphaPixel(data, row + x * 4, accum);
      }
    }
  });
}

/**
 * Painterly Cumulus Clouds Multi-Tip (256x256 x 4 asymmetric sculpted sky puffs):
 * Crisper sunlit billowing upper domes dissolving into soft misty horizontal bases
 * for dramatic fantasy skies & Studio Ghibli / MTG cloudscapes.
 */
export function generatePainterlyCloudSubTip(variant: number = 0): string {
  const vIdx = ((Math.floor(variant) % 4) + 4) % 4;
  return buildCachedPng(`pro:painterly-cloud-256-v${vIdx}`, HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x62007 + vIdx * 0x4b93);
    const nCoarse = makePeriodicGrid(16, rand);
    const nMed = makePeriodicGrid(32, rand);
    const half = size * 0.5;

    interface Puff {
      x: number;
      y: number;
      rx: number;
      ry: number;
      w: number;
    }
    const puffs: Puff[] = [];
    const numPuffs = 6;
    for (let i = 0; i < numPuffs; i++) {
      const u = (i / (numPuffs - 1)) * 2 - 1; // left to right
      const arch = 1.0 - u * u * 0.72;
      puffs.push({
        x: half + u * size * 0.27 + (rand() - 0.5) * 14,
        y: half + size * (0.08 - arch * 0.18) + (rand() - 0.5) * 14,
        rx: size * (0.16 + arch * 0.11 + rand() * 0.05),
        ry: size * (0.14 + arch * 0.11 + rand() * 0.05),
        w: 0.78 + arch * 0.22,
      });
    }

    for (let y = 0; y < size; y++) {
      const yFrac = y / size; // 0 = top sunlit billows, 1 = soft misty base
      const baseFade = 1.0 - smoothstep(0.56, 0.90, yFrac);
      const topCrisp = 1.0 - smoothstep(0.28, 0.65, yFrac); // crisper upper cloud rim
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const wx = (samplePeriodic(nCoarse, 16, x * 0.05, y * 0.05) - 0.5) * 18;
        const wy = (samplePeriodic(nCoarse, 16, x * 0.05 + 6.3, y * 0.05 + 2.7) - 0.5) * 16;
        let shape = 0;
        for (let i = 0; i < puffs.length; i++) {
          const pf = puffs[i];
          const d = Math.hypot((x + wx - pf.x) / pf.rx, (y + wy - pf.y) / pf.ry);
          if (d < 1.05) {
            const edgeStart = 0.26 + topCrisp * 0.44;
            const v = (1.0 - smoothstep(edgeStart, 1.02, d)) * pf.w;
            if (v > shape) shape = v;
          }
        }
        if (shape <= 0.006) continue;
        const billow = 0.78 + 0.22 * samplePeriodic(nMed, 32, x * 0.12, y * 0.12);
        const alpha = shape * billow * (0.18 + 0.82 * baseFade);
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Woven Cloth & Brocade Grain Tip (256x256):
 * Tactile organic textile pad infused with crisp cross-hatched brocade & linen threads
 * for painting embroidered medieval sleeves, tunics, scarves & woven fabric highlights.
 */
export function generateWovenFabricTip(): string {
  return buildCachedPng('pro:woven-fabric-256', HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x62108);
    const nCoarse = makePeriodicGrid(16, rand);
    const nFine = makePeriodicGrid(64, rand);
    const half = size * 0.5;
    const rad = size * 0.46;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      const weft = Math.sin(y * 0.58) * 0.5 + 0.5;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const warpNoise = (samplePeriodic(nCoarse, 16, x * 0.06, y * 0.06) - 0.5) * 0.16;
        const r = Math.hypot(dx, dy) / (rad * (1.0 + warpNoise));
        if (r >= 1.0) continue;

        const env = 1.0 - smoothstep(0.45, 0.99, r);
        const warp = Math.sin(x * 0.58) * 0.5 + 0.5;
        // Subtle diamond brocade twill weave pattern
        const twill = Math.sin((x + y) * 0.29) * Math.cos((x - y) * 0.29) * 0.24;
        const weave = clamp01(warp * 0.44 + weft * 0.44 + 0.12 + twill);
        const yarn = 0.84 + 0.16 * samplePeriodic(nFine, 64, x * 0.34, y * 0.34);
        const alpha = env * (0.28 + 0.72 * smoothstep(0.20, 0.78, weave)) * yarn;
        if (alpha > 0.004) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Luminous Magic & Rim Glow Tip (256x256):
 * True optical point-spread bloom core: radiant smooth Gaussian center merging seamlessly
 * into an exponential inverse-square light halo with zero ring banding.
 */
export function generateLuminousBloomTip(): string {
  return buildCachedPng('pro:luminous-bloom-256', HI_TIP_SIZE, (data, size) => {
    const half = size * 0.5;
    const rad = size * 0.49;

    for (let y = 0; y < size; y++) {
      const dy = y - half + 0.5;
      const row = y * size * 4;
      for (let x = 0; x < size; x++) {
        const dx = x - half + 0.5;
        const r = Math.hypot(dx, dy) / rad;
        if (r >= 1.0) continue;

        // Smooth optical lens bloom: bright Gaussian center + wide atmospheric halo tapering to 0
        const windowCut = 1.0 - smoothstep(0.84, 1.0, r);
        const core = Math.exp(-r * r * 7.2);
        const halo = Math.pow(1.0 - r, 2.6);
        const alpha = clamp01((core * 0.58 + halo * 0.42) * windowCut);
        if (alpha > 0.003) writeAlphaPixel(data, row + x * 4, alpha);
      }
    }
  });
}

/**
 * Fine Film & Stipple Dust Multi-Tip (256x256 x 3 organic stochastic micro-grain variants):
 * Delicate non-tiling fine stipple dust & photographic film grain for finishing smooth portraits & skies.
 */
export function generateFineStippleSubTip(variant: number = 0): string {
  const vIdx = ((Math.floor(variant) % 3) + 3) % 3;
  return buildCachedPng(`pro:fine-stipple-256-v${vIdx}`, HI_TIP_SIZE, (data, size) => {
    const rand = createPrng(0x62209 + vIdx * 0x3b71);
    const half = size * 0.5;
    const maxRad = size * 0.46;

    // Scatter 360 crisp delicate 1.5..3.4px micro-grains directly into buffer (ultra-fast O(360)!)
    const grainCount = 360;
    for (let i = 0; i < grainCount; i++) {
      const th = rand() * Math.PI * 2;
      const rNorm = Math.pow(rand(), 0.62);
      const cx = half + Math.cos(th) * rNorm * maxRad;
      const cy = half + Math.sin(th) * rNorm * maxRad;
      const gRad = 1.5 + Math.pow(rand(), 1.8) * 2.0;
      const env = 0.5 * (1.0 + Math.cos(rNorm * Math.PI));
      const strength = (0.48 + rand() * 0.52) * (0.40 + 0.60 * env);

      const x0 = Math.max(0, Math.floor(cx - gRad - 1));
      const x1 = Math.min(size - 1, Math.ceil(cx + gRad + 1));
      const y0 = Math.max(0, Math.floor(cy - gRad - 1));
      const y1 = Math.min(size - 1, Math.ceil(cy + gRad + 1));
      for (let py = y0; py <= y1; py++) {
        const dy = py - cy;
        const row = py * size * 4;
        for (let px = x0; px <= x1; px++) {
          const dx = px - cx;
          const d = Math.hypot(dx, dy) / gRad;
          if (d < 1.0) {
            const a = (1.0 - smoothstep(0.25, 1.0, d)) * strength;
            const idx = row + px * 4;
            const prevA = data[idx + 3] / 255;
            if (a > prevA) {
              writeAlphaPixel(data, idx, a);
            }
          }
        }
      }
    }
  });
}
