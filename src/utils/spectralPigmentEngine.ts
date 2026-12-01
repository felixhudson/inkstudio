/**
 * Clean-Room 8-Band Spectral Two-Constant Kubelka-Munk + Saunderson Pigment Engine for Ink Studio.
 *
 * Implements analytical subtractive paint physics directly from classic optical theory:
 * - Paul Kubelka & Franz Munk (1931), two-constant absorption K(lambda) and scattering S model
 * - J. L. Saunderson (1942), air-binder surface & internal Fresnel reflection correction (k1, k2)
 * - 8-band visible reflectance spectrum (410, 450, 490, 525, 565, 600, 640, 680 nm)
 * - 12-float linear spectral mixing state:
 *     [u0..u7, S, resR, resG, resB]
 *   where u_i = S * cbrt((1 - R_i)^2 / (2 * R_i)) is the perceptually compressed
 *   cube-root Kubelka-Munk absorption density, S is the pigment bulk scattering factor,
 *   and (resR, resG, resB) are linear-RGB residuals ensuring exact color identity across
 *   the entire sRGB gamut.
 *
 * Zero external lookup tables, zero fitted polynomials, zero GPU texture units required.
 *
 * Properties:
 * - Blue + Yellow -> vibrant natural Green
 * - Dark saturated pigments diluted over White -> luminous high-chroma tints (Cerulean, Rose, Teal, Royal Blue)
 * - Multi-color blending (blur, tip diffusion, radial sampling) is strictly linear in 12-float spectral state
 * - Exact self-mix invariance: mix(c, c, t) === c
 * - Strict achromatic neutrality for Black + White / neutral grayscale mixes
 */

import type { CspBrushCombineMode, LayerItem } from '../types/editor';
import type { SparseTileGrid } from './tileEngine';

/** 8 spectral absorption-root bands + 1 scattering scalar S + 3 linear RGB residuals. */
export const SPECTRAL_STATE_SIZE = 12;

export interface PigmentRgb {
  r: number;
  g: number;
  b: number;
}

const INV_255 = 1 / 255;

// Saunderson (1942) air-binder reflection constants (paint medium n ~= 1.5)
const SAUNDERSON_K1 = 0.0052;
const SAUNDERSON_INV_ONE_MINUS_K1 = 1.0 / (1.0 - SAUNDERSON_K1);
const SAUNDERSON_K2 = 0.38;
const SAUNDERSON_ONE_MINUS_K2 = 1.0 - SAUNDERSON_K2;
const REFL_FLOOR = 0.0004;
const REFL_SPAN = 0.999 - REFL_FLOOR;
const INV_REFL_SPAN = 1.0 / REFL_SPAN;
const REFL_CLAMP_MIN = REFL_FLOOR;
const REFL_CLAMP_MAX = 0.9995;
// Two-constant Kubelka-Munk bulk scattering: carbon black has very low scattering,
// chromatic pigments scatter proportionally to peak reflectance & luminance, and TiO2 white reaches 1.0
const SCATTER_BASE = 0.04;
const SCATTER_LUM = 0.12;
const SCATTER_MAX = 0.66;
const SCATTER_WHITE = 0.18;

// 8-band visible spectrum (410, 450, 490, 525, 565, 600, 640, 680 nm)
// Non-negative normalized sensor integration weights (each channel sums to 1.0)
const W_R = new Float32Array([0.0, 0.0, 0.0, 0.0, 0.0, 0.34, 0.48, 0.18]);
const W_G = new Float32Array([0.0, 0.0, 0.06, 0.56, 0.38, 0.0, 0.0, 0.0]);
const W_B = new Float32Array([0.26, 0.66, 0.08, 0.0, 0.0, 0.0, 0.0, 0.0]);

// Smooth physical reflectance basis curves across the 8 bands (410..680 nm)
const B_R = new Float32Array([0.24, 0.014, 0.001, 0.001, 0.13, 0.96, 1.0, 1.0]);
const B_G = new Float32Array([0.001, 0.001, 0.08, 0.995, 1.0, 0.65, 0.015, 0.001]);
const B_B = new Float32Array([1.0, 1.0, 0.96, 0.52, 0.028, 0.001, 0.001, 0.06]);
const B_C = new Float32Array([0.85, 0.995, 1.0, 0.995, 0.62, 0.002, 0.001, 0.001]);
const B_M = new Float32Array([1.0, 0.995, 0.08, 0.001, 0.003, 0.85, 1.0, 1.0]);
const B_Y = new Float32Array([0.004, 0.004, 0.02, 0.98, 1.0, 1.0, 1.0, 1.0]);

// Exact IEC 61966-2-1 sRGB -> Linear RGB lookup table (256 entries, interpolated for floats)
const SRGB_TO_LINEAR_LUT = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  SRGB_TO_LINEAR_LUT[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

// Fast Linear RGB [0..1] -> sRGB [0..255] lookup table (4096 entries, interpolated)
const LIN_TO_SRGB_SIZE = 4096;
const LIN_TO_SRGB_LUT = new Float32Array(LIN_TO_SRGB_SIZE + 1);
for (let i = 0; i <= LIN_TO_SRGB_SIZE; i++) {
  const v = i / LIN_TO_SRGB_SIZE;
  const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  LIN_TO_SRGB_LUT[i] = s <= 0 ? 0 : s >= 1 ? 255 : s * 255;
}

function srgbToLinear(c255: number): number {
  if (c255 <= 0) return 0;
  if (c255 >= 255) return 1;
  const idx = c255 | 0;
  const frac = c255 - idx;
  if (idx >= 255) return 1;
  const v0 = SRGB_TO_LINEAR_LUT[idx];
  return frac > 0 ? v0 + (SRGB_TO_LINEAR_LUT[idx + 1] - v0) * frac : v0;
}

function linearToSrgb255(c: number): number {
  if (c <= 0) return 0;
  if (c >= 1) return 255;
  if (c <= 0.0031308) return c * (12.92 * 255);
  const pos = c * LIN_TO_SRGB_SIZE;
  const idx = pos | 0;
  const v0 = LIN_TO_SRGB_LUT[idx];
  return v0 + (LIN_TO_SRGB_LUT[idx + 1] - v0) * (pos - idx);
}

function clamp255(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : v;
}

function measuredToInternal(rm: number): number {
  const x = rm > SAUNDERSON_K1 ? (rm - SAUNDERSON_K1) * SAUNDERSON_INV_ONE_MINUS_K1 : 0;
  const ri = x / (SAUNDERSON_ONE_MINUS_K2 + SAUNDERSON_K2 * x);
  return REFL_FLOOR + ri * REFL_SPAN;
}

function internalToMeasured(ri: number): number {
  const rRaw = (ri - REFL_FLOOR) * INV_REFL_SPAN;
  const r = rRaw <= 0 ? 0 : rRaw >= 1 ? 1 : rRaw;
  const x = (SAUNDERSON_ONE_MINUS_K2 * r) / (1.0 - SAUNDERSON_K2 * r);
  return SAUNDERSON_K1 + (1.0 - SAUNDERSON_K1) * x;
}

// 256-slot direct-mapped cache for srgbToSpectralStateOut (zero heap allocation in hot loops)
const ENC_CACHE_SIZE = 256;
const ENC_CACHE_MASK = ENC_CACHE_SIZE - 1;
const _encCacheKeys = new Int32Array(ENC_CACHE_SIZE).fill(-1);
// Each slot stores [u0..u7, S, baseR, baseG, baseB]; exact residual is computed from input linear RGB
const _encCacheVals = new Float32Array(ENC_CACHE_SIZE * SPECTRAL_STATE_SIZE);

// Reusable scratch buffers for zero-allocation hot-loop mixing
const _z1 = new Float32Array(SPECTRAL_STATE_SIZE);
const _z2 = new Float32Array(SPECTRAL_STATE_SIZE);
const _zMix = new Float32Array(SPECTRAL_STATE_SIZE);
const _whiteMixRgb: PigmentRgb = { r: 0, g: 0, b: 0 };
const _compRgb: PigmentRgb = { r: 0, g: 0, b: 0 };

/**
 * Encodes an sRGB color [0..255] into 12 spectral two-constant Kubelka-Munk state components
 * written into `out[offset .. offset + 11]`. Zero heap allocations.
 */
export function srgbToSpectralStateOut(
  r255: number,
  g255: number,
  b255: number,
  out: Float32Array,
  offset: number
): void {
  const cr = r255 <= 0 ? 0 : r255 >= 255 ? 255 : r255;
  const cg = g255 <= 0 ? 0 : g255 >= 255 ? 255 : g255;
  const cb = b255 <= 0 ? 0 : b255 >= 255 ? 255 : b255;

  const lr = srgbToLinear(cr);
  const lg = srgbToLinear(cg);
  const lb = srgbToLinear(cb);

  const rInt = (cr + 0.5) | 0;
  const gInt = (cg + 0.5) | 0;
  const bInt = (cb + 0.5) | 0;
  const key = (rInt << 16) | (gInt << 8) | bInt;
  const slot = ((rInt * 73) ^ (gInt * 151) ^ (bInt * 233)) & ENC_CACHE_MASK;

  if (_encCacheKeys[slot] === key) {
    const base = slot * SPECTRAL_STATE_SIZE;
    out[offset] = _encCacheVals[base];
    out[offset + 1] = _encCacheVals[base + 1];
    out[offset + 2] = _encCacheVals[base + 2];
    out[offset + 3] = _encCacheVals[base + 3];
    out[offset + 4] = _encCacheVals[base + 4];
    out[offset + 5] = _encCacheVals[base + 5];
    out[offset + 6] = _encCacheVals[base + 6];
    out[offset + 7] = _encCacheVals[base + 7];
    out[offset + 8] = _encCacheVals[base + 8];
    out[offset + 9] = lr - _encCacheVals[base + 9];
    out[offset + 10] = lg - _encCacheVals[base + 10];
    out[offset + 11] = lb - _encCacheVals[base + 11];
    return;
  }

  // Evaluate quantized integer sRGB key into cache for stable cache reuse
  const qr = SRGB_TO_LINEAR_LUT[rInt];
  const qg = SRGB_TO_LINEAR_LUT[gInt];
  const qb = SRGB_TO_LINEAR_LUT[bInt];

  const rr = measuredToInternal(qr);
  const gg = measuredToInternal(qg);
  const bb = measuredToInternal(qb);

  const lum = 0.2126 * qr + 0.7152 * qg + 0.0722 * qb;
  const minQ = qr < qg ? (qr < qb ? qr : qb) : qg < qb ? qg : qb;
  const maxQ = qr > qg ? (qr > qb ? qr : qb) : qg > qb ? qg : qb;
  const S =
    SCATTER_BASE +
    SCATTER_LUM * Math.sqrt(lum <= 0 ? 0 : lum >= 1 ? 1 : lum) +
    SCATTER_MAX * Math.cbrt(maxQ <= 0 ? 0 : maxQ >= 1 ? 1 : maxQ) +
    SCATTER_WHITE * Math.sqrt(minQ <= 0 ? 0 : minQ >= 1 ? 1 : minQ);

  let w: number;
  let c: number;
  let p: number;
  let secBasis: Float32Array;
  let priBasis: Float32Array;
  if (rr <= gg && rr <= bb) {
    w = rr;
    if (gg <= bb) {
      c = gg - rr;
      p = bb - gg;
      secBasis = B_C;
      priBasis = B_B;
    } else {
      c = bb - rr;
      p = gg - bb;
      secBasis = B_C;
      priBasis = B_G;
    }
  } else if (gg <= rr && gg <= bb) {
    w = gg;
    if (rr <= bb) {
      c = rr - gg;
      p = bb - rr;
      secBasis = B_M;
      priBasis = B_B;
    } else {
      c = bb - gg;
      p = rr - bb;
      secBasis = B_M;
      priBasis = B_R;
    }
  } else {
    w = bb;
    if (rr <= gg) {
      c = rr - bb;
      p = gg - rr;
      secBasis = B_Y;
      priBasis = B_G;
    } else {
      c = gg - bb;
      p = rr - gg;
      secBasis = B_Y;
      priBasis = B_R;
    }
  }

  const base = slot * SPECTRAL_STATE_SIZE;
  let br = 0;
  let bg = 0;
  let bbAcc = 0;

  for (let i = 0; i < 8; i++) {
    const sp = w + c * secBasis[i] + p * priBasis[i];
    const rc = sp < REFL_CLAMP_MIN ? REFL_CLAMP_MIN : sp > REFL_CLAMP_MAX ? REFL_CLAMP_MAX : sp;
    const rm = internalToMeasured(rc);
    br += rm * W_R[i];
    bg += rm * W_G[i];
    bbAcc += rm * W_B[i];
    const oneMinusR = 1.0 - rc;
    const ks = (oneMinusR * oneMinusR) / (2.0 * rc);
    const u = S * Math.cbrt(ks);
    out[offset + i] = u;
    _encCacheVals[base + i] = u;
  }

  out[offset + 8] = S;
  out[offset + 9] = lr - br;
  out[offset + 10] = lg - bg;
  out[offset + 11] = lb - bbAcc;

  _encCacheKeys[slot] = key;
  _encCacheVals[base + 8] = S;
  _encCacheVals[base + 9] = br;
  _encCacheVals[base + 10] = bg;
  _encCacheVals[base + 11] = bbAcc;
}

/**
 * Decodes 12 spectral Kubelka-Munk state components from `state[offset .. offset + 11]`
 * back into sRGB [0..255] written directly into `out`. Zero heap allocations.
 */
export function spectralStateToSrgbOut(
  state: Float32Array,
  offset: number,
  out: PigmentRgb
): PigmentRgb {
  const s = state[offset + 8];
  const invS = 1.0 / (s > 1e-6 ? s : 1e-6);

  let mr = 0;
  let mg = 0;
  let mb = 0;

  // Band 0 (410nm): W_B = 0.26
  {
    const u = state[offset] * invS;
    const ks = u > 0 ? u * u * u : 0;
    const rm = internalToMeasured(1.0 + ks - Math.sqrt(ks * ks + 2.0 * ks));
    mb += rm * 0.26;
  }
  // Band 1 (450nm): W_B = 0.66
  {
    const u = state[offset + 1] * invS;
    const ks = u > 0 ? u * u * u : 0;
    const rm = internalToMeasured(1.0 + ks - Math.sqrt(ks * ks + 2.0 * ks));
    mb += rm * 0.66;
  }
  // Band 2 (490nm): W_G = 0.06, W_B = 0.08
  {
    const u = state[offset + 2] * invS;
    const ks = u > 0 ? u * u * u : 0;
    const rm = internalToMeasured(1.0 + ks - Math.sqrt(ks * ks + 2.0 * ks));
    mg += rm * 0.06;
    mb += rm * 0.08;
  }
  // Band 3 (525nm): W_G = 0.56
  {
    const u = state[offset + 3] * invS;
    const ks = u > 0 ? u * u * u : 0;
    const rm = internalToMeasured(1.0 + ks - Math.sqrt(ks * ks + 2.0 * ks));
    mg += rm * 0.56;
  }
  // Band 4 (565nm): W_G = 0.38
  {
    const u = state[offset + 4] * invS;
    const ks = u > 0 ? u * u * u : 0;
    const rm = internalToMeasured(1.0 + ks - Math.sqrt(ks * ks + 2.0 * ks));
    mg += rm * 0.38;
  }
  // Band 5 (600nm): W_R = 0.34
  {
    const u = state[offset + 5] * invS;
    const ks = u > 0 ? u * u * u : 0;
    const rm = internalToMeasured(1.0 + ks - Math.sqrt(ks * ks + 2.0 * ks));
    mr += rm * 0.34;
  }
  // Band 6 (640nm): W_R = 0.48
  {
    const u = state[offset + 6] * invS;
    const ks = u > 0 ? u * u * u : 0;
    const rm = internalToMeasured(1.0 + ks - Math.sqrt(ks * ks + 2.0 * ks));
    mr += rm * 0.48;
  }
  // Band 7 (680nm): W_R = 0.18
  {
    const u = state[offset + 7] * invS;
    const ks = u > 0 ? u * u * u : 0;
    const rm = internalToMeasured(1.0 + ks - Math.sqrt(ks * ks + 2.0 * ks));
    mr += rm * 0.18;
  }

  out.r = linearToSrgb255(mr + state[offset + 9]);
  out.g = linearToSrgb255(mg + state[offset + 10]);
  out.b = linearToSrgb255(mb + state[offset + 11]);
  return out;
}

/**
 * Zero-allocation physical 8-band spectral Kubelka-Munk color mixer writing sRGB [0..255] into `out`.
 * `pigmentStrength` in [0..1]: 0.0 = regular linear sRGB blend, 1.0 = full spectral pigment blend.
 */
export function pigmentMixRgbOut(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
  weight2: number,
  pigmentStrength: number,
  out: PigmentRgb
): PigmentRgb {
  const t = weight2 <= 0 ? 0 : weight2 >= 1 ? 1 : weight2;
  if (t <= 0.0001) {
    out.r = clamp255(r1);
    out.g = clamp255(g1);
    out.b = clamp255(b1);
    return out;
  }
  if (t >= 0.9999) {
    out.r = clamp255(r2);
    out.g = clamp255(g2);
    out.b = clamp255(b2);
    return out;
  }

  const strength = pigmentStrength <= 0 ? 0 : pigmentStrength >= 1 ? 1 : pigmentStrength;
  const dr = r2 - r1;
  const dg = g2 - g1;
  const db = b2 - b1;
  const linR = r1 + dr * t;
  const linG = g1 + dg * t;
  const linB = b1 + db * t;

  if (strength <= 0.005 || dr * dr + dg * dg + db * db < 1.0) {
    out.r = clamp255(linR);
    out.g = clamp255(linG);
    out.b = clamp255(linB);
    return out;
  }

  // Smooth achromatic neutrality guard: when both inputs are neutral gray (Black/Gray/White),
  // keep the blend strictly achromatic and perceptually smooth.
  const max1 = r1 > g1 ? (r1 > b1 ? r1 : b1) : g1 > b1 ? g1 : b1;
  const min1 = r1 < g1 ? (r1 < b1 ? r1 : b1) : g1 < b1 ? g1 : b1;
  const max2 = r2 > g2 ? (r2 > b2 ? r2 : b2) : g2 > b2 ? g2 : b2;
  const min2 = r2 < g2 ? (r2 < b2 ? r2 : b2) : g2 < b2 ? g2 : b2;
  const maxChroma = Math.max(max1 - min1, max2 - min2);
  if (maxChroma <= 1.0) {
    out.r = clamp255(linR);
    out.g = clamp255(linG);
    out.b = clamp255(linB);
    return out;
  }

  srgbToSpectralStateOut(r1, g1, b1, _z1, 0);
  srgbToSpectralStateOut(r2, g2, b2, _z2, 0);

  const invT = 1.0 - t;
  for (let i = 0; i < SPECTRAL_STATE_SIZE; i++) {
    _zMix[i] = invT * _z1[i] + t * _z2[i];
  }
  spectralStateToSrgbOut(_zMix, 0, out);

  // Smoothly ramp spectral strength for near-achromatic pairs (chroma in (1..8])
  let effStrength = strength;
  if (maxChroma < 8.0) {
    const chromaRamp = (maxChroma - 1.0) / 7.0;
    effStrength *= chromaRamp * chromaRamp * (3.0 - 2.0 * chromaRamp);
  }

  if (effStrength >= 0.995) {
    return out;
  }

  out.r = clamp255(linR + (out.r - linR) * effStrength);
  out.g = clamp255(linG + (out.g - linG) * effStrength);
  out.b = clamp255(linB + (out.b - linB) * effStrength);
  return out;
}

/**
 * Optical pigment-over-white encoding for translucent strokes painted onto an empty
 * transparent layer sitting over a white canvas ground.
 *
 * Solves for the minimal valid RGBA pixel (outR, outG, outB, outA) such that standard
 * `source-over` compositing over white (255, 255, 255) reproduces the exact spectral
 * Kubelka-Munk dilution `pigmentMix(White, src, sA, strength)`:
 *   outRGB * outA + 255 * (1 - outA) === pigmentMix(White, src, sA, strength)
 */
export function encodePigmentOverWhiteOut(
  sr: number,
  sg: number,
  sb: number,
  sA: number,
  pigmentStrength: number,
  out: [number, number, number, number]
): void {
  if (sA <= 0.0001) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 0;
    return;
  }
  if (sA >= 0.999) {
    out[0] = clamp255(Math.round(sr));
    out[1] = clamp255(Math.round(sg));
    out[2] = clamp255(Math.round(sb));
    out[3] = 255;
    return;
  }
  if (pigmentStrength <= 0.005) {
    out[0] = clamp255(Math.round(sr));
    out[1] = clamp255(Math.round(sg));
    out[2] = clamp255(Math.round(sb));
    out[3] = clamp255(Math.round(sA * 255));
    return;
  }

  pigmentMixRgbOut(255, 255, 255, sr, sg, sb, sA, pigmentStrength, _whiteMixRgb);
  const pr = _whiteMixRgb.r;
  const pg = _whiteMixRgb.g;
  const pb = _whiteMixRgb.b;

  const minC = pr < pg ? (pr < pb ? pr : pb) : pg < pb ? pg : pb;
  const minValidA = 1.0 - minC * INV_255;
  const outA = sA > minValidA ? sA : minValidA;

  if (outA <= 0.0001) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 0;
    return;
  }

  const bg = 255.0 * (1.0 - outA);
  const invOutA = 1.0 / outA;
  out[0] = clamp255(Math.round((pr - bg) * invOutA));
  out[1] = clamp255(Math.round((pg - bg) * invOutA));
  out[2] = clamp255(Math.round((pb - bg) * invOutA));
  out[3] = clamp255(Math.round(outA * 255.0));
}

/**
 * Returns true if the given brush combine mode is compatible with physical pigment compositing.
 */
export function isPigmentCompatibleCombineMode(mode?: CspBrushCombineMode): boolean {
  return (
    !mode ||
    mode === 'normal' ||
    mode === 'pass-through' ||
    mode === 'compare-density' ||
    mode === 'behind'
  );
}

/**
 * Composites a single brush/stroke RGBA pixel (0..255) over a destination pixel (0..255)
 * using 8-band spectral Kubelka-Munk pigment mixing.
 * Matches `PIGMENT_DRAFT_FRAGMENT_SHADER` in WebGL2 1-to-1 for zero-pop live/commit parity.
 */
export function compositePigmentOverPixelInto(
  dr: number,
  dg: number,
  db: number,
  da: number,
  sr: number,
  sg: number,
  sb: number,
  effA: number,
  pigmentStrength: number,
  pigmentWhiteGround: boolean,
  compositeOp: 'source-over' | 'destination-out' | 'source-atop',
  combineMode: CspBrushCombineMode | undefined,
  out: [number, number, number, number]
): void {
  const mode: CspBrushCombineMode = combineMode ?? 'normal';
  const sA = effA * INV_255;

  if (compositeOp === 'source-atop') {
    if (da === 0) {
      out[0] = dr;
      out[1] = dg;
      out[2] = db;
      out[3] = 0;
      return;
    }
    if (mode === 'behind') {
      if (da >= 255) {
        out[0] = dr;
        out[1] = dg;
        out[2] = db;
        out[3] = da;
        return;
      }
      const dA = da * INV_255;
      const rem = (1.0 - dA) * sA;
      const denom = dA + rem;
      if (denom > 1e-5) {
        pigmentMixRgbOut(dr, dg, db, sr, sg, sb, rem / denom, pigmentStrength, _compRgb);
        out[0] = clamp255(Math.round(_compRgb.r));
        out[1] = clamp255(Math.round(_compRgb.g));
        out[2] = clamp255(Math.round(_compRgb.b));
      } else {
        out[0] = dr;
        out[1] = dg;
        out[2] = db;
      }
      out[3] = da;
      return;
    }
    if (effA >= 255) {
      out[0] = sr;
      out[1] = sg;
      out[2] = sb;
      out[3] = da;
      return;
    }
    pigmentMixRgbOut(dr, dg, db, sr, sg, sb, sA, pigmentStrength, _compRgb);
    out[0] = clamp255(Math.round(_compRgb.r));
    out[1] = clamp255(Math.round(_compRgb.g));
    out[2] = clamp255(Math.round(_compRgb.b));
    out[3] = da;
    return;
  }

  if (mode === 'behind') {
    if (da >= 255) {
      out[0] = dr;
      out[1] = dg;
      out[2] = db;
      out[3] = da;
      return;
    }
    if (da === 0) {
      if (pigmentWhiteGround && effA < 255) {
        encodePigmentOverWhiteOut(sr, sg, sb, sA, pigmentStrength, out);
      } else {
        out[0] = sr;
        out[1] = sg;
        out[2] = sb;
        out[3] = effA;
      }
      return;
    }
    const dA = da * INV_255;
    const rem = sA * (1.0 - dA);
    const compA = dA + rem;
    if (compA > 1e-5) {
      pigmentMixRgbOut(dr, dg, db, sr, sg, sb, rem / compA, pigmentStrength, _compRgb);
      out[0] = clamp255(Math.round(_compRgb.r));
      out[1] = clamp255(Math.round(_compRgb.g));
      out[2] = clamp255(Math.round(_compRgb.b));
      out[3] = clamp255(Math.round(compA * 255));
    } else {
      out[0] = dr;
      out[1] = dg;
      out[2] = db;
      out[3] = da;
    }
    return;
  }

  if (da === 0) {
    if (pigmentWhiteGround && effA < 255) {
      encodePigmentOverWhiteOut(sr, sg, sb, sA, pigmentStrength, out);
    } else {
      out[0] = sr;
      out[1] = sg;
      out[2] = sb;
      out[3] = effA;
    }
    return;
  }

  if (mode === 'compare-density') {
    const dA = da * INV_255;
    const dstW = dA * (1.0 - sA);
    const denom = sA + dstW;
    if (denom <= 1e-5) {
      out[0] = dr;
      out[1] = dg;
      out[2] = db;
      out[3] = da;
      return;
    }
    pigmentMixRgbOut(dr, dg, db, sr, sg, sb, sA / denom, pigmentStrength, _compRgb);
    out[0] = clamp255(Math.round(_compRgb.r));
    out[1] = clamp255(Math.round(_compRgb.g));
    out[2] = clamp255(Math.round(_compRgb.b));
    out[3] = effA > da ? effA : da;
    return;
  }

  // Standard source-over in spectral Kubelka-Munk pigment space
  if (effA >= 255) {
    out[0] = sr;
    out[1] = sg;
    out[2] = sb;
    out[3] = 255;
    return;
  }

  const dA = da * INV_255;
  const compA = sA + dA * (1.0 - sA);
  if (compA <= 1e-5) {
    out[0] = dr;
    out[1] = dg;
    out[2] = db;
    out[3] = da;
    return;
  }

  // Optical white-paper ground compositing for translucent pixels over a visible white canvas
  if (pigmentWhiteGround && da < 255) {
    const invDA = 1.0 - dA;
    const visDr = dr * dA + 255.0 * invDA;
    const visDg = dg * dA + 255.0 * invDA;
    const visDb = db * dA + 255.0 * invDA;
    pigmentMixRgbOut(visDr, visDg, visDb, sr, sg, sb, sA, pigmentStrength, _compRgb);
    const pr = _compRgb.r;
    const pg = _compRgb.g;
    const pb = _compRgb.b;
    const minC = pr < pg ? (pr < pb ? pr : pb) : pg < pb ? pg : pb;
    const minValidA = 1.0 - minC * INV_255;
    const outA = compA > minValidA ? compA : minValidA;
    if (outA <= 1e-5) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
      return;
    }
    const bg = 255.0 * (1.0 - outA);
    const invOutA = 1.0 / outA;
    out[0] = clamp255(Math.round((pr - bg) * invOutA));
    out[1] = clamp255(Math.round((pg - bg) * invOutA));
    out[2] = clamp255(Math.round((pb - bg) * invOutA));
    out[3] = clamp255(Math.round(outA * 255.0));
    return;
  }

  const t = sA / compA;
  pigmentMixRgbOut(dr, dg, db, sr, sg, sb, t, pigmentStrength, _compRgb);
  out[0] = clamp255(Math.round(_compRgb.r));
  out[1] = clamp255(Math.round(_compRgb.g));
  out[2] = clamp255(Math.round(_compRgb.b));
  out[3] = clamp255(Math.round(compA * 255));
}

/**
 * Detects whether the active layer sits over a visible light/white paper background
 * (e.g., default white `layer-bg`), used to enable optical pigment-over-white dilution
 * on transparent pixels.
 */
export function detectWhitePaperGround(
  layers: LayerItem[] | undefined,
  activeLayerId: string | null | undefined,
  grid?: SparseTileGrid | null
): boolean {
  if (!layers || layers.length === 0) return true;
  const isBgId = (id: string) => id === 'layer-bg' || id.startsWith('layer-bg');
  if (activeLayerId && isBgId(activeLayerId)) {
    return true;
  }
  const bgLayer = layers.find((l) => isBgId(l.id));
  if (!bgLayer) return false;
  if (!bgLayer.visible || bgLayer.opacity < 0.5) return false;

  if (grid) {
    try {
      const tile = grid.getTile(bgLayer.id, 0, 0, 0);
      if (tile) {
        if (tile.solidColorU32 !== undefined) {
          const u = tile.solidColorU32;
          const r = u & 0xff;
          const g = (u >>> 8) & 0xff;
          const b = (u >>> 16) & 0xff;
          const a = (u >>> 24) & 0xff;
          if (a < 180) return false;
          return 0.299 * r + 0.587 * g + 0.114 * b >= 205;
        }
        const px = grid.getPixelRGBA(bgLayer.id, 0, 0);
        if (px[3] >= 180) {
          return 0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2] >= 205;
        }
      }
    } catch {
      // Fallback to light ground assumption when bg layer is visible
    }
  }
  return true;
}

// ============================================================================
// Pure Analytical GLSL Module (WebGL1 & WebGL2 compatible, zero LUT textures)
// ============================================================================

export const SPECTRAL_PIGMENT_GLSL = `
float kmMeasuredToInternal(float rm) {
  float x = max(0.0, (rm - 0.0052) * 1.00522718);
  float ri = x / (0.62 + 0.38 * x);
  return 0.0004 + ri * 0.9986;
}

float kmInternalToMeasured(float ri) {
  float r = clamp((ri - 0.0004) * 1.00140196, 0.0, 1.0);
  float x = (0.62 * r) / max(0.0001, 1.0 - 0.38 * r);
  return 0.0052 + 0.9948 * x;
}

vec3 kmSrgbToLinear(vec3 c) {
  vec3 cl = clamp(c, 0.0, 1.0);
  vec3 lo = cl / 12.92;
  vec3 hi = pow((cl + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), cl));
}

vec3 kmLinearToSrgb(vec3 c) {
  vec3 cl = clamp(c, 0.0, 1.0);
  vec3 lo = cl * 12.92;
  vec3 hi = 1.055 * pow(max(cl, vec3(0.00001)), vec3(1.0 / 2.4)) - 0.055;
  return clamp(mix(lo, hi, step(vec3(0.0031308), cl)), 0.0, 1.0);
}

float kmBandRefl(vec3 ir, float bR, float bG, float bB, float bC, float bM, float bY) {
  if (ir.r <= ir.g && ir.r <= ir.b) {
    if (ir.g <= ir.b) {
      return ir.r + (ir.g - ir.r) * bC + (ir.b - ir.g) * bB;
    }
    return ir.r + (ir.b - ir.r) * bC + (ir.g - ir.b) * bG;
  } else if (ir.g <= ir.r && ir.g <= ir.b) {
    if (ir.r <= ir.b) {
      return ir.g + (ir.r - ir.g) * bM + (ir.b - ir.r) * bB;
    }
    return ir.g + (ir.b - ir.g) * bM + (ir.r - ir.b) * bR;
  } else {
    if (ir.r <= ir.g) {
      return ir.b + (ir.r - ir.b) * bY + (ir.g - ir.r) * bG;
    }
    return ir.b + (ir.g - ir.b) * bY + (ir.r - ir.g) * bR;
  }
}

float kmMixBandVal(float r1, float r2, float w1, float w2) {
  float c1 = clamp(r1, 0.0004, 0.9995);
  float c2 = clamp(r2, 0.0004, 0.9995);
  float d1 = 1.0 - c1;
  float d2 = 1.0 - c2;
  float ks1 = (d1 * d1) / (2.0 * c1);
  float ks2 = (d2 * d2) / (2.0 * c2);
  float u1 = ks1 > 1e-12 ? pow(ks1, 0.33333334) : 0.0;
  float u2 = ks2 > 1e-12 ? pow(ks2, 0.33333334) : 0.0;
  float um = max(0.0, u1 * w1 + u2 * w2);
  float ks = um * um * um;
  return kmInternalToMeasured(1.0 + ks - sqrt(ks * ks + 2.0 * ks));
}

vec3 mixPigmentsGpu(vec3 c1, vec3 c2, float t, float strength) {
  float ct = clamp(t, 0.0, 1.0);
  vec3 lin = mix(c1, c2, ct);
  float s = clamp(strength, 0.0, 1.0);
  if (s <= 0.005 || ct <= 0.0001 || ct >= 0.9999) {
    return lin;
  }
  float ch1 = max(max(c1.r, c1.g), c1.b) - min(min(c1.r, c1.g), c1.b);
  float ch2 = max(max(c2.r, c2.g), c2.b) - min(min(c2.r, c2.g), c2.b);
  float maxCh = max(ch1, ch2);
  if (maxCh <= 0.004) {
    return lin;
  }

  vec3 l1 = kmSrgbToLinear(c1);
  vec3 l2 = kmSrgbToLinear(c2);
  vec3 ir1 = vec3(kmMeasuredToInternal(l1.r), kmMeasuredToInternal(l1.g), kmMeasuredToInternal(l1.b));
  vec3 ir2 = vec3(kmMeasuredToInternal(l2.r), kmMeasuredToInternal(l2.g), kmMeasuredToInternal(l2.b));

  float lum1 = dot(l1, vec3(0.2126, 0.7152, 0.0722));
  float lum2 = dot(l2, vec3(0.2126, 0.7152, 0.0722));
  float min1 = min(min(l1.r, l1.g), l1.b);
  float min2 = min(min(l2.r, l2.g), l2.b);
  float max1 = clamp(max(max(l1.r, l1.g), l1.b), 0.0, 1.0);
  float max2 = clamp(max(max(l2.r, l2.g), l2.b), 0.0, 1.0);
  float cMax1 = max1 > 1e-12 ? pow(max1, 0.33333334) : 0.0;
  float cMax2 = max2 > 1e-12 ? pow(max2, 0.33333334) : 0.0;
  float sc1 = 0.04 + 0.12 * sqrt(clamp(lum1, 0.0, 1.0)) + 0.66 * cMax1 + 0.18 * sqrt(clamp(min1, 0.0, 1.0));
  float sc2 = 0.04 + 0.12 * sqrt(clamp(lum2, 0.0, 1.0)) + 0.66 * cMax2 + 0.18 * sqrt(clamp(min2, 0.0, 1.0));
  float invT = 1.0 - ct;
  float w1 = (invT * sc1) / max(0.000001, invT * sc1 + ct * sc2);
  float w2 = 1.0 - w1;

  vec3 b1 = vec3(0.0);
  vec3 b2 = vec3(0.0);
  vec3 mBase = vec3(0.0);

  float r1, r2, rm1, rm2, rmM;

  // Band 0 (410nm): W_B = 0.26
  r1 = clamp(kmBandRefl(ir1, 0.240, 0.001, 1.000, 0.850, 1.000, 0.004), 0.0004, 0.9995);
  r2 = clamp(kmBandRefl(ir2, 0.240, 0.001, 1.000, 0.850, 1.000, 0.004), 0.0004, 0.9995);
  b1.b += kmInternalToMeasured(r1) * 0.26;
  b2.b += kmInternalToMeasured(r2) * 0.26;
  mBase.b += kmMixBandVal(r1, r2, w1, w2) * 0.26;

  // Band 1 (450nm): W_B = 0.66
  r1 = clamp(kmBandRefl(ir1, 0.014, 0.001, 1.000, 0.995, 0.995, 0.004), 0.0004, 0.9995);
  r2 = clamp(kmBandRefl(ir2, 0.014, 0.001, 1.000, 0.995, 0.995, 0.004), 0.0004, 0.9995);
  b1.b += kmInternalToMeasured(r1) * 0.66;
  b2.b += kmInternalToMeasured(r2) * 0.66;
  mBase.b += kmMixBandVal(r1, r2, w1, w2) * 0.66;

  // Band 2 (490nm): W_G = 0.06, W_B = 0.08
  r1 = clamp(kmBandRefl(ir1, 0.001, 0.080, 0.960, 1.000, 0.080, 0.020), 0.0004, 0.9995);
  r2 = clamp(kmBandRefl(ir2, 0.001, 0.080, 0.960, 1.000, 0.080, 0.020), 0.0004, 0.9995);
  rm1 = kmInternalToMeasured(r1);
  rm2 = kmInternalToMeasured(r2);
  rmM = kmMixBandVal(r1, r2, w1, w2);
  b1.g += rm1 * 0.06; b1.b += rm1 * 0.08;
  b2.g += rm2 * 0.06; b2.b += rm2 * 0.08;
  mBase.g += rmM * 0.06; mBase.b += rmM * 0.08;

  // Band 3 (525nm): W_G = 0.56
  r1 = clamp(kmBandRefl(ir1, 0.001, 0.995, 0.520, 0.995, 0.001, 0.980), 0.0004, 0.9995);
  r2 = clamp(kmBandRefl(ir2, 0.001, 0.995, 0.520, 0.995, 0.001, 0.980), 0.0004, 0.9995);
  b1.g += kmInternalToMeasured(r1) * 0.56;
  b2.g += kmInternalToMeasured(r2) * 0.56;
  mBase.g += kmMixBandVal(r1, r2, w1, w2) * 0.56;

  // Band 4 (565nm): W_G = 0.38
  r1 = clamp(kmBandRefl(ir1, 0.130, 1.000, 0.028, 0.620, 0.003, 1.000), 0.0004, 0.9995);
  r2 = clamp(kmBandRefl(ir2, 0.130, 1.000, 0.028, 0.620, 0.003, 1.000), 0.0004, 0.9995);
  b1.g += kmInternalToMeasured(r1) * 0.38;
  b2.g += kmInternalToMeasured(r2) * 0.38;
  mBase.g += kmMixBandVal(r1, r2, w1, w2) * 0.38;

  // Band 5 (600nm): W_R = 0.34
  r1 = clamp(kmBandRefl(ir1, 0.960, 0.650, 0.001, 0.002, 0.850, 1.000), 0.0004, 0.9995);
  r2 = clamp(kmBandRefl(ir2, 0.960, 0.650, 0.001, 0.002, 0.850, 1.000), 0.0004, 0.9995);
  b1.r += kmInternalToMeasured(r1) * 0.34;
  b2.r += kmInternalToMeasured(r2) * 0.34;
  mBase.r += kmMixBandVal(r1, r2, w1, w2) * 0.34;

  // Band 6 (640nm): W_R = 0.48
  r1 = clamp(kmBandRefl(ir1, 1.000, 0.015, 0.001, 0.001, 1.000, 1.000), 0.0004, 0.9995);
  r2 = clamp(kmBandRefl(ir2, 1.000, 0.015, 0.001, 0.001, 1.000, 1.000), 0.0004, 0.9995);
  b1.r += kmInternalToMeasured(r1) * 0.48;
  b2.r += kmInternalToMeasured(r2) * 0.48;
  mBase.r += kmMixBandVal(r1, r2, w1, w2) * 0.48;

  // Band 7 (680nm): W_R = 0.18
  r1 = clamp(kmBandRefl(ir1, 1.000, 0.001, 0.060, 0.001, 1.000, 1.000), 0.0004, 0.9995);
  r2 = clamp(kmBandRefl(ir2, 1.000, 0.001, 0.060, 0.001, 1.000, 1.000), 0.0004, 0.9995);
  b1.r += kmInternalToMeasured(r1) * 0.18;
  b2.r += kmInternalToMeasured(r2) * 0.18;
  mBase.r += kmMixBandVal(r1, r2, w1, w2) * 0.18;

  vec3 res1 = l1 - b1;
  vec3 res2 = l2 - b2;
  vec3 pig = kmLinearToSrgb(mBase + res1 * invT + res2 * ct);

  float effS = s * smoothstep(0.004, 0.032, maxCh);
  return mix(lin, pig, effS);
}
`;
