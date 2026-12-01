/**
 * NaturalPaintRenderer.ts
 * Sparse Dual-Channel (RGBA + Paint Heightmap) Natural Paint & Impasto Relief Engine.
 *
 * Implements:
 * 1. Continuous bristle strand capsule rasterization with cross-section groove profiles.
 * 2. Physical Paint-to-Canvas-Tooth interaction (valley fill at high load/pressure vs.
 *    crisp valley-skipping dry-brush at low load/light pressure/tilt) across all 4
 *    spatial grain mapping modes (`canvas-locked`, `brush-aligned`, `stroke-flow`, `random-per-stroke`).
 * 3. 3D Impasto Micro-Relief shading (3x3 Sobel normal derivation, directional diffuse ridge
 *    lighting, Blinn-Phong gloss specular, valley micro-AO, and watercolor granulation/wet-edge).
 * 4. Identical live draft & pointer-up tile commit parity (zero visual pop on pointer-up).
 */

import type {
  BrushSettings,
  GrainMappingMode,
  ImpastoSettings,
  NaturalPaintSettings,
  Point,
  SurfaceTextureId,
} from '../types/editor';
import {
  DEFAULT_IMPASTO_SETTINGS,
  DEFAULT_NATURAL_PAINT_SETTINGS,
} from '../types/editor';
import {
  getSurfaceTextureGradField,
  getSurfaceTextureHeightField,
  isBuiltinSurfaceTextureUrl,
  SURFACE_TEXELS_PER_PX,
  SURFACE_TEXTURE_SIZE,
  SurfaceGradientField,
} from '../utils/proceduralBrushTips';
import { LayerPixelSampler } from '../utils/colorMixingEngine';
import { PigmentRgb, pigmentMixRgbOut } from '../utils/spectralPigmentEngine';
import {
  BRISTLE_SEG_STRIDE,
  BristleRibbonEngine,
  BristleStrandBatch,
  extractBristleStrokeConfig,
} from './BristleRibbonEngine';
import { centripetalCatmullRomToBezier, evaluateFastSpline } from './BrushEngine';

const CHUNK_SIZE = 128;
const CHUNK_SHIFT = 7;
const CHUNK_MASK = CHUNK_SIZE - 1;
const CHUNK_PIXELS = CHUNK_SIZE * CHUNK_SIZE;
const WET_EDGE_Y_STRIDE = CHUNK_SIZE * 2;
const SURFACE_TEX_MASK = SURFACE_TEXTURE_SIZE - 1;

// Precomputed module-level LUTs (256 bins over [0..1]) to eliminate per-pixel Math.sqrt/Math.sin/Math.pow
const LUT_STEPS = 256;
const GROOVE_CROWN_LUT = new Float32Array(LUT_STEPS + 1);
const TROUGH_CARVE_LUT = new Float32Array(LUT_STEPS + 1);
const POW_145_INV_LUT = new Float32Array(LUT_STEPS + 1);
const POW_135_LUT = new Float32Array(LUT_STEPS + 1);
for (let i = 0; i <= LUT_STEPS; i++) {
  const x = i / LUT_STEPS;
  const uCrown = 1.0 - x * x;
  GROOVE_CROWN_LUT[i] = uCrown > 0 ? Math.sqrt(uCrown) * (0.35 + 0.65 * uCrown) : 0;
  TROUGH_CARVE_LUT[i] =
    x > 0.6 && x < 0.98 ? Math.sin(((x - 0.6) / 0.38) * Math.PI) * 0.42 : 0;
  POW_145_INV_LUT[i] = Math.pow(Math.max(0, 1.0 - x), 1.45);
  POW_135_LUT[i] = Math.pow(x, 1.35);
}

// Module-level pooled scratch canvas & RGBA buffer for zero-alloc per-frame live blits
let pooledScratchDoc: Document | null = null;
let pooledScratchCanvas: HTMLCanvasElement | null = null;
let pooledScratchCtx: CanvasRenderingContext2D | null = null;
let pooledRgbaBuf = new Uint8ClampedArray(0);

// Weak cache extracting luminance height fields from custom uploaded paper textures
const customTextureHeightCache = new WeakMap<
  HTMLImageElement,
  { data: Uint8Array; width: number; height: number }
>();

function getCustomTextureHeightField(
  img?: HTMLImageElement
): { data: Uint8Array; width: number; height: number } | null {
  if (!img || img.complete === false) return null;
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  if (w <= 0 || h <= 0) return null;

  const hit = customTextureHeightCache.get(img);
  if (hit) return hit;

  if (typeof document === 'undefined') return null;
  try {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const lum = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      const a = pixels[p + 3];
      const y = Math.round(pixels[p] * 0.299 + pixels[p + 1] * 0.587 + pixels[p + 2] * 0.114);
      lum[i] = a < 250 ? 255 - a : y;
    }
    const entry = { data: lum, width: w, height: h };
    customTextureHeightCache.set(img, entry);
    return entry;
  } catch {
    return null;
  }
}

export interface GrainSampleParams {
  mappingMode: GrainMappingMode;
  surfaceId: SurfaceTextureId;
  customTex: { data: Uint8Array; width: number; height: number } | null;
  dualSurfaceId?: SurfaceTextureId;
  dualGrainDepth: number;
  grainDepth: number;
  scale: number;
  rotateRad: number;
  contrast: number;
  contrastFactor?: number;
  brightness: number;
  inverted: boolean;
  strokeOffsetX: number;
  strokeOffsetY: number;
  strokeCos: number;
  strokeSin: number;
}

/**
 * Samples the surface elevation H_canvas in [0..1] for any spatial mapping mode.
 */
export function evaluateMappedSurfaceHeight(
  params: GrainSampleParams,
  worldX: number,
  worldY: number,
  arcU: number,
  acrossV: number,
  brushHalfWidth: number,
  segCos: number,
  segSin: number
): number {
  let sx = worldX;
  let sy = worldY;

  switch (params.mappingMode) {
    case 'brush-aligned': {
      // Map into brush-local coordinates aligned with the segment tangent/normal
      const lx = worldX * segCos + worldY * segSin;
      const ly = -worldX * segSin + worldY * segCos;
      sx = lx;
      sy = ly;
      break;
    }
    case 'stroke-flow': {
      // Continuous stroke UV: u = arcLength, v = across-width in pixels
      sx = arcU;
      sy = acrossV * Math.max(8, brushHalfWidth);
      break;
    }
    case 'random-per-stroke': {
      const rx = worldX * params.strokeCos - worldY * params.strokeSin + params.strokeOffsetX;
      const ry = worldX * params.strokeSin + worldY * params.strokeCos + params.strokeOffsetY;
      sx = rx;
      sy = ry;
      break;
    }
    case 'canvas-locked':
    default:
      break;
  }

  const invScale = 1.0 / Math.max(0.05, params.scale);
  let tx = sx * invScale;
  let ty = sy * invScale;

  if (Math.abs(params.rotateRad) > 1e-4) {
    const c = Math.cos(params.rotateRad);
    const s = Math.sin(params.rotateRad);
    const rx = tx * c - ty * s;
    const ry = tx * s + ty * c;
    tx = rx;
    ty = ry;
  }

  let g: number;
  if (params.customTex) {
    const { data, width, height } = params.customTex;
    const fx = Math.floor(tx);
    const fy = Math.floor(ty);
    const ix0 = ((fx % width) + width) % width;
    const iy0 = ((fy % height) + height) % height;
    const ix1 = (ix0 + 1) % width;
    const iy1 = (iy0 + 1) % height;
    const u = tx - fx;
    const v = ty - fy;
    const v00 = data[iy0 * width + ix0];
    const v10 = data[iy0 * width + ix1];
    const v01 = data[iy1 * width + ix0];
    const v11 = data[iy1 * width + ix1];
    g = (v00 + (v10 - v00) * u + ((v01 + (v11 - v01) * u) - (v00 + (v10 - v00) * u)) * v) / 255.0;
  } else {
    // High-DPI 2x oversampled texel coordinates with 2-tap rotated-grid anti-aliasing (zero moire!)
    const field = getSurfaceTextureHeightField(params.surfaceId);
    const mask = SURFACE_TEXTURE_SIZE - 1;
    const htx = tx * SURFACE_TEXELS_PER_PX;
    const hty = ty * SURFACE_TEXELS_PER_PX;

    // Sample tap A (-0.32, +0.24) and tap B (+0.32, -0.24) in 1024x1024 high-DPI space
    const ax = htx - 0.32;
    const ay = hty + 0.24;
    const afx = Math.floor(ax);
    const afy = Math.floor(ay);
    const au = ax - afx;
    const av = ay - afy;
    const ax0 = afx & mask;
    const ay0 = afy & mask;
    const ax1 = (afx + 1) & mask;
    const ay1 = (afy + 1) & mask;
    const rA0 = ay0 * SURFACE_TEXTURE_SIZE;
    const rA1 = ay1 * SURFACE_TEXTURE_SIZE;
    const a00 = field[rA0 + ax0];
    const a10 = field[rA0 + ax1];
    const a01 = field[rA1 + ax0];
    const a11 = field[rA1 + ax1];
    const gA = a00 + (a10 - a00) * au + ((a01 + (a11 - a01) * au) - (a00 + (a10 - a00) * au)) * av;

    const bx = htx + 0.32;
    const by = hty - 0.24;
    const bfx = Math.floor(bx);
    const bfy = Math.floor(by);
    const bu = bx - bfx;
    const bv = by - bfy;
    const bx0 = bfx & mask;
    const by0 = bfy & mask;
    const bx1 = (bfx + 1) & mask;
    const by1 = (bfy + 1) & mask;
    const rB0 = by0 * SURFACE_TEXTURE_SIZE;
    const rB1 = by1 * SURFACE_TEXTURE_SIZE;
    const b00 = field[rB0 + bx0];
    const b10 = field[rB0 + bx1];
    const b01 = field[rB1 + bx0];
    const b11 = field[rB1 + bx1];
    const gB = b00 + (b10 - b00) * bu + ((b01 + (b11 - b01) * bu) - (b00 + (b10 - b00) * bu)) * bv;

    g = (gA + gB) * (0.5 / 255.0);
  }

  if (params.dualSurfaceId && params.dualGrainDepth > 0.01) {
    const dualField = getSurfaceTextureHeightField(params.dualSurfaceId);
    const mask = SURFACE_TEXTURE_SIZE - 1;
    const dtx = tx * SURFACE_TEXELS_PER_PX * 1.35;
    const dty = ty * SURFACE_TEXELS_PER_PX * 1.35;
    const dx = Math.floor(dtx) & mask;
    const dy = Math.floor(dty) & mask;
    const dg = dualField[dy * SURFACE_TEXTURE_SIZE + dx] / 255.0;
    g = g * (1.0 - params.dualGrainDepth * 0.5) + dg * (params.dualGrainDepth * 0.5);
  }

  if (params.inverted) g = 1.0 - g;
  if (params.brightness !== 0) g += params.brightness / 100.0;
  if (params.contrast !== 0) {
    const cf = params.contrastFactor ?? Math.pow(Math.max(0.05, 1.0 + params.contrast / 100.0), 2);
    g = (g - 0.5) * cf + 0.5;
  }
  return g <= 0 ? 0 : g >= 1 ? 1 : g;
}

/**
 * Physical "Paint <-> Canvas Tooth" contact evaluation.
 * - High paintLoad + strong pressure -> fills canvas valleys opaquely.
 * - Low paintLoad / light pressure / high tilt / dryBrush -> skips valleys and deposits
 *   pigment only on raised weave crowns!
 */
export function evaluatePaintCanvasContact(
  canvasHeight: number,
  paintLoad: number,
  pressure: number,
  tiltMag: number,
  grainDepth: number,
  dryBrush: number,
  penetrationCurve?: [number, number][]
): number {
  if (grainDepth <= 0.005 && dryBrush <= 0.005) return 1.0;

  const curvedP = penetrationCurve
    ? evaluateFastSpline(pressure, penetrationCurve)
    : Math.max(0, Math.min(1, pressure));
  const load = Math.max(0, Math.min(1, paintLoad));

  // Heavy paint load & firm pressure push pigment deep into canvas valleys;
  // exhausted bristles, light pressure, or tilted strokes skim across peaks.
  const tiltReduction = 1.0 - Math.max(0, Math.min(1, tiltMag)) * 0.45;
  const penetration = Math.max(
    0,
    Math.min(1, (curvedP * 0.50 + load * 0.50) * (0.38 + 0.62 * load) * tiltReduction)
  );

  // Soft, woven dry-brush transition across fine canvas threads (no harsh blocky checkerboard)
  const effectiveDry = Math.max(dryBrush, grainDepth * 0.68);
  const cutoff = effectiveDry * (1.0 - penetration * 0.84) * 0.76;
  const softness = 0.14 + (1.0 - effectiveDry) * 0.22;
  const t = Math.max(0, Math.min(1, (canvasHeight - cutoff) / Math.max(0.06, softness)));
  const smooth = t * t * (3.0 - 2.0 * t);

  // At high load & firm pressure, pigment cleanly fills canvas valleys for solid layering;
  // on dry edges/light strokes, weave peaks still catch crisp dry-brush texture
  const maskStrength = Math.max(
    0,
    Math.min(1, grainDepth * (1.0 - penetration * 0.92) + dryBrush * (1.0 - load * 0.94))
  );
  return 1.0 - maskStrength + maskStrength * smooth;
}

interface PaintChunk {
  cx: number;
  cy: number;
  // Straight RGBA + Paint Height stored in Float32 for banding-free accumulation
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  a: Float32Array;
  height: Float32Array;
  // Compact 1-byte cached canvas tooth (0 = uncached, 1..255 = [0..1]) & 1-byte bristle index (-1..63)
  tooth: Uint8Array;
  lastArcU: Float32Array;
  lastBristle: Int8Array;
}

const chunkPool: PaintChunk[] = [];
const MAX_CHUNK_POOL = 96;

function acquireChunk(cx: number, cy: number): PaintChunk {
  const recycled = chunkPool.pop();
  if (recycled) {
    recycled.cx = cx;
    recycled.cy = cy;
    recycled.r.fill(0);
    recycled.g.fill(0);
    recycled.b.fill(0);
    recycled.a.fill(0);
    recycled.height.fill(0);
    recycled.tooth.fill(0);
    recycled.lastArcU.fill(-9999);
    recycled.lastBristle.fill(-1);
    return recycled;
  }
  const lastArcU = new Float32Array(CHUNK_PIXELS);
  lastArcU.fill(-9999);
  const lastBristle = new Int8Array(CHUNK_PIXELS);
  lastBristle.fill(-1);
  return {
    cx,
    cy,
    r: new Float32Array(CHUNK_PIXELS),
    g: new Float32Array(CHUNK_PIXELS),
    b: new Float32Array(CHUNK_PIXELS),
    a: new Float32Array(CHUNK_PIXELS),
    height: new Float32Array(CHUNK_PIXELS),
    tooth: new Uint8Array(CHUNK_PIXELS),
    lastArcU,
    lastBristle,
  };
}

function releaseChunk(chunk: PaintChunk): void {
  if (chunkPool.length < MAX_CHUNK_POOL) {
    chunkPool.push(chunk);
  }
}

/**
 * Checks whether a BrushSettings configuration should use the Natural Paint / Bristle Ribbon core.
 */
export function isNaturalPaintBrush(bs: Partial<BrushSettings> | undefined): boolean {
  if (!bs) return false;
  return Boolean(
    bs.renderMode === 'bristle-ribbon' ||
      bs.renderMode === 'bristle-hybrid' ||
      bs.naturalPaint?.enabled ||
      bs.impasto?.enabled
  );
}

/**
 * Computes directional 3D light unit vector from azimuth & elevation degrees.
 */
export function computeImpastoLightVector(
  azimuthDeg: number,
  elevationDeg: number
): { lx: number; ly: number; lz: number } {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (Math.max(5, Math.min(85, elevationDeg)) * Math.PI) / 180;
  const cosEl = Math.cos(el);
  const lx = Math.cos(az) * cosEl;
  const ly = Math.sin(az) * cosEl;
  const lz = Math.sin(el);
  const len = Math.hypot(lx, ly, lz) || 1;
  return { lx: lx / len, ly: ly / len, lz: lz / len };
}

/**
 * Stroke-scoped Natural Paint accumulator & relief shader.
 * Shared identically by live stroke streaming (draftCanvas), pointer-up tile commit,
 * Brush Studio scratchpad, and brush preview thumbnails.
 */
export class NaturalPaintStrokeSession {
  public readonly engine: BristleRibbonEngine;
  public readonly settings: BrushSettings;
  public readonly strokeColor: string;
  public readonly grainParams: GrainSampleParams;
  public readonly impasto: ImpastoSettings;
  public readonly natural: NaturalPaintSettings;
  public readonly wetEdge: number;
  public readonly granulation: number;

  private readonly chunks = new Map<number, PaintChunk>();
  private readonly chunkStrideX = 65536;
  private pendingTapPoint: Point | null = null;
  private hasEmittedSegment: boolean = false;
  // Pre-resolved surface & specular LUTs (zero Map.get / trig / Math.pow in inner pixel loops!)
  private readonly surfaceField: Uint8Array | null;
  private readonly dualSurfaceField: Uint8Array | null;
  private surfaceGradField: SurfaceGradientField | null = null;
  private readonly grainInvScale: number;
  private readonly grainRotCos: number;
  private readonly grainRotSin: number;
  private readonly hasGrainRot: boolean;
  private readonly satinSpecLut: Float32Array | null;
  private readonly glossSpecLut: Float32Array | null;

  // Reusable Float32 scratch grids for smooth Sobel impasto relief & 3D cast-shadow ray-marching (zero GC!)
  private hGridRaw: Float32Array = new Float32Array(0);
  private hGridTmp: Float32Array = new Float32Array(0);
  private hGridSmooth: Float32Array = new Float32Array(0);
  private toothGrid: Float32Array = new Float32Array(0);
  private rowPaintMinX: Int32Array = new Int32Array(0);
  private rowPaintMaxX: Int32Array = new Int32Array(0);
  private smoothRowMinX: Int32Array = new Int32Array(0);
  private smoothRowMaxX: Int32Array = new Int32Array(0);
  private castRowMinX: Int32Array = new Int32Array(0);
  private castRowMaxX: Int32Array = new Int32Array(0);

  // Per-frame deferred dirty region for batched shading & blit (1 flush per animation frame!)
  private pendingDirtyMinX: number = Infinity;
  private pendingDirtyMinY: number = Infinity;
  private pendingDirtyMaxX: number = -Infinity;
  private pendingDirtyMaxY: number = -Infinity;

  public minX: number = Infinity;
  public minY: number = Infinity;
  public maxX: number = -Infinity;
  public maxY: number = -Infinity;

  constructor(
    settings: BrushSettings,
    strokeColor: string,
    totalLength?: number,
    strokeSeed: number = 1337
  ) {
    this.settings = settings;
    this.strokeColor = strokeColor;
    const cfg = extractBristleStrokeConfig(settings, strokeColor, totalLength, strokeSeed);
    this.engine = new BristleRibbonEngine(cfg);
    this.impasto = {
      ...DEFAULT_IMPASTO_SETTINGS,
      ...(settings.impasto || {}),
    };
    this.natural = {
      ...DEFAULT_NATURAL_PAINT_SETTINGS,
      ...(settings.naturalPaint || {}),
    };
    this.wetEdge = Math.max(0, Math.min(1, settings.wetEdge ?? 0));
    this.granulation = Math.max(0, Math.min(1, settings.naturalPaint?.granulation ?? 0));

    // Deterministic per-stroke offset/rotation for 'random-per-stroke' grain mapping
    const s1 = ((strokeSeed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const s2 = ((strokeSeed * 22695477 + 1) >>> 0) / 4294967296;
    const s3 = ((strokeSeed * 1103515245 + 12345) >>> 0) / 4294967296;
    const randRot = s3 * Math.PI * 2;

    // Prefer native 1024x1024 power-of-two heightfield for built-in surface textures (avoiding
    // 512x512 swatch PNG getImageData extraction stall and slow % modulo) while keeping custom
    // uploaded/imported paper textures working seamlessly.
    const paperUrl = settings.paperTextureImage?.src || settings.paperTexture;
    const isBuiltinSurfacePaper = Boolean(
      settings.surfaceTextureId && (!paperUrl || isBuiltinSurfaceTextureUrl(paperUrl))
    );
    const customTex = isBuiltinSurfacePaper
      ? null
      : getCustomTextureHeightField(settings.paperTextureImage);

    const surfaceId = settings.surfaceTextureId ?? 'linen-canvas';
    const scale = Math.max(0.1, settings.paperTextureScale ?? 1.0);
    const rotateRad = ((settings.paperTextureRotate ?? 0) * Math.PI) / 180;

    this.grainParams = {
      mappingMode: settings.grainMappingMode ?? 'canvas-locked',
      surfaceId,
      customTex,
      dualSurfaceId: settings.dualSurfaceTextureId,
      dualGrainDepth: Math.max(0, Math.min(1, settings.dualGrainDepth ?? 0)),
      grainDepth: Math.max(0, Math.min(1, settings.grain ?? settings.textureDensity ?? 0)),
      scale,
      rotateRad,
      contrast: settings.paperTextureContrast ?? 0,
      contrastFactor:
        (settings.paperTextureContrast ?? 0) !== 0
          ? Math.pow(Math.max(0.05, 1.0 + (settings.paperTextureContrast ?? 0) / 100.0), 2)
          : 1.0,
      brightness: settings.paperTextureBrightness ?? 0,
      inverted: Boolean(settings.paperTextureInverted),
      strokeOffsetX: s1 * SURFACE_TEXTURE_SIZE,
      strokeOffsetY: s2 * SURFACE_TEXTURE_SIZE,
      strokeCos: Math.cos(randRot),
      strokeSin: Math.sin(randRot),
    };

    this.surfaceField = customTex ? null : getSurfaceTextureHeightField(surfaceId);
    this.dualSurfaceField =
      settings.dualSurfaceTextureId && this.grainParams.dualGrainDepth > 0.01
        ? getSurfaceTextureHeightField(settings.dualSurfaceTextureId)
        : null;
    this.grainInvScale = 1.0 / Math.max(0.05, scale);
    this.hasGrainRot = Math.abs(rotateRad) > 1e-4;
    this.grainRotCos = this.hasGrainRot ? Math.cos(rotateRad) : 1;
    this.grainRotSin = this.hasGrainRot ? Math.sin(rotateRad) : 0;

    if (this.impasto.enabled && this.impasto.depth > 0.01) {
      const impGloss = this.impasto.gloss;
      const satinExp = 10 + impGloss * 11;
      const glossExp = 30 + impGloss * 46;
      const sLut = new Float32Array(LUT_STEPS + 1);
      const gLut = new Float32Array(LUT_STEPS + 1);
      for (let i = 0; i <= LUT_STEPS; i++) {
        const x = i / LUT_STEPS;
        sLut[i] = Math.pow(x, satinExp);
        gLut[i] = Math.pow(x, glossExp);
      }
      this.satinSpecLut = sLut;
      this.glossSpecLut = gLut;
    } else {
      this.satinSpecLut = null;
      this.glossSpecLut = null;
    }
  }

  private getOrCreateChunk(cx: number, cy: number): PaintChunk {
    const key = cy * this.chunkStrideX + cx;
    let ch = this.chunks.get(key);
    if (!ch) {
      ch = acquireChunk(cx, cy);
      this.chunks.set(key, ch);
    }
    return ch;
  }

  private getChunk(cx: number, cy: number): PaintChunk | undefined {
    return this.chunks.get(cy * this.chunkStrideX + cx);
  }

  private sampleAccumAlpha(x: number, y: number): number {
    const ch = this.getChunk(x >> CHUNK_SHIFT, y >> CHUNK_SHIFT);
    if (!ch) return 0;
    return ch.a[((y & CHUNK_MASK) << CHUNK_SHIFT) + (x & CHUNK_MASK)];
  }

  /**
   * Rasterizes a batch of continuous bristle strand capsules into the sparse RGBA + Height chunks.
   */
  public rasterizeBatch(batch: BristleStrandBatch): { minX: number; minY: number; maxX: number; maxY: number } | null {
    if (batch.count <= 0) return null;
    const data = batch.data;
    const grainDepth = this.grainParams.grainDepth;
    const dryBrush = this.natural.dryBrush;
    const penCurve = this.natural.penetrationCurve;
    const hasGrainOrDry = grainDepth > 0.005 || dryBrush > 0.005;
    const hasStaticGrain =
      this.grainParams.mappingMode === 'canvas-locked' ||
      this.grainParams.mappingMode === 'random-per-stroke';
    const surfaceField = this.surfaceField;
    const canInlineCanvasLockedGrain = Boolean(
      surfaceField &&
        !this.grainParams.customTex &&
        !this.dualSurfaceField &&
        !this.hasGrainRot &&
        this.grainParams.mappingMode === 'canvas-locked'
    );
    const grainTexScale = this.grainInvScale * SURFACE_TEXELS_PER_PX;
    const grainInverted = this.grainParams.inverted;
    const grainBrightnessAdd = this.grainParams.brightness !== 0 ? this.grainParams.brightness / 100.0 : 0;
    const grainHasContrast = this.grainParams.contrast !== 0;
    const grainContrastFactor = this.grainParams.contrastFactor ?? 1.0;

    const effectiveDry = Math.max(dryBrush, grainDepth * 0.68);
    const softnessInv = 1.0 / Math.max(0.06, 0.14 + (1.0 - effectiveDry) * 0.22);
    const bristleRelief = this.impasto.enabled ? this.impasto.bristleRelief : 0.4;
    const edgeSoft = Math.max(1.25, Math.min(2.5, 1.4 + (1.0 - bristleRelief) * 1.0));
    const halfEdgeSoft = edgeSoft * 0.5;
    const invEdgeSoft = 1.0 / edgeSoft;
    const halfBrushW = Math.max(2, (this.settings.size || 24) * 0.5);
    const selfPassWindow = Math.max(14, halfBrushW * 0.9);
    const pigmentStrength = this.engine.config.naturalPaint.pigmentMixingStrength;
    const usePigmentBlend = pigmentStrength > 0.005;
    const mixScratch: PigmentRgb = { r: 0, g: 0, b: 0 };

    let dMinX = Infinity;
    let dMinY = Infinity;
    let dMaxX = -Infinity;
    let dMaxY = -Infinity;

    for (let s = 0; s < batch.count; s++) {
      const base = s * BRISTLE_SEG_STRIDE;
      const a0 = data[base + 7];
      const a1 = data[base + 11];
      if (a0 <= 0.002 && a1 <= 0.002) continue;

      const x0 = data[base + 0];
      const y0 = data[base + 1];
      const x1 = data[base + 2];
      const y1 = data[base + 3];
      const r0 = data[base + 4];
      const g0 = data[base + 5];
      const b0 = data[base + 6];
      const r1 = data[base + 8];
      const g1 = data[base + 9];
      const b1 = data[base + 10];
      const rad0 = data[base + 12];
      const rad1 = data[base + 13];
      const load0 = data[base + 14];
      const load1 = data[base + 15];
      const h0 = data[base + 16];
      const h1 = data[base + 17];
      const arcU0 = data[base + 18];
      const arcU1 = data[base + 19];
      const acrossV = data[base + 20];
      const pressure = data[base + 21];
      const tiltMag = data[base + 22];
      const bristleIdx = data[base + 23] | 0;
      const isUnderBed = bristleIdx < 0;

      const maxRad = rad0 > rad1 ? (rad0 > 0.75 ? rad0 : 0.75) : rad1 > 0.75 ? rad1 : 0.75;
      const maxRBound = maxRad + 0.85;
      const pad = Math.ceil(maxRad + 1.5);
      const bx0 = Math.floor((x0 < x1 ? x0 : x1) - pad);
      const by0 = Math.floor((y0 < y1 ? y0 : y1) - pad);
      const bx1 = Math.ceil((x0 > x1 ? x0 : x1) + pad);
      const by1 = Math.ceil((y0 > y1 ? y0 : y1) + pad);

      if (bx0 < dMinX) dMinX = bx0;
      if (by0 < dMinY) dMinY = by0;
      if (bx1 > dMaxX) dMaxX = bx1;
      if (by1 > dMaxY) dMaxY = by1;

      const sdx = x1 - x0;
      const sdy = y1 - y0;
      const lenSq = sdx * sdx + sdy * sdy;
      const segLen = Math.sqrt(lenSq);
      const invLenSq = lenSq > 1e-6 ? 1.0 / lenSq : 0;
      const segCos = segLen > 1e-4 ? sdx / segLen : 1;
      const segSin = segLen > 1e-4 ? sdy / segLen : 0;
      const canTightenScanline = (sdy > 0.5 || sdy < -0.5) && segLen > maxRBound;
      const invSdy = canTightenScanline ? 1.0 / sdy : 0;

      const curvedP = hasGrainOrDry
        ? penCurve
          ? evaluateFastSpline(pressure, penCurve)
          : pressure <= 0
          ? 0
          : pressure >= 1
          ? 1
          : pressure
        : 0;
      const tiltReduction = 1.0 - (tiltMag <= 0 ? 0 : tiltMag >= 1 ? 1 : tiltMag) * 0.45;
      const dRad = rad1 - rad0;
      const dA = a1 - a0;
      const dLoad = load1 - load0;
      const dH = h1 - h0;
      const dArcU = arcU1 - arcU0;
      const dR = r1 - r0;
      const dG = g1 - g0;
      const dB = b1 - b0;

      for (let py = by0; py <= by1; py++) {
        const cy = py >> CHUNK_SHIFT;
        const lyOff = (py & CHUNK_MASK) << CHUNK_SHIFT;
        const yCenter = py + 0.5;
        const dy0 = yCenter - y0;
        let rowMinX = bx0;
        let rowMaxX = bx1;
        if (canTightenScanline) {
          let tA = (yCenter - maxRBound - y0) * invSdy;
          let tB = (yCenter + maxRBound - y0) * invSdy;
          if (tA > tB) {
            const tmp = tA;
            tA = tB;
            tB = tmp;
          }
          if (tA < 0) tA = 0;
          else if (tA > 1) tA = 1;
          if (tB < 0) tB = 0;
          else if (tB > 1) tB = 1;
          const xA = x0 + sdx * tA;
          const xB = x0 + sdx * tB;
          const xLo = Math.floor((xA < xB ? xA : xB) - maxRBound);
          const xHi = Math.ceil((xA > xB ? xA : xB) + maxRBound);
          if (xLo > rowMinX) rowMinX = xLo;
          if (xHi < rowMaxX) rowMaxX = xHi;
          if (rowMinX > rowMaxX) continue;
        }

        let cachedCx = -999999;
        let cachedCh: PaintChunk | null = null;
        const hty = canInlineCanvasLockedGrain ? yCenter * grainTexScale : 0;
        const afy = canInlineCanvasLockedGrain ? Math.floor(hty) : 0;
        const av = hty - afy;
        const rA0 = (afy & SURFACE_TEX_MASK) * SURFACE_TEXTURE_SIZE;
        const rA1 = ((afy + 1) & SURFACE_TEX_MASK) * SURFACE_TEXTURE_SIZE;
        const dtDx = sdx * invLenSq;
        let tRaw = lenSq > 1e-6 ? ((rowMinX + 0.5 - x0) * sdx + dy0 * sdy) * invLenSq : 0;

        if (isUnderBed) {
          for (let px = rowMinX; px <= rowMaxX; px++, tRaw += dtDx) {
            const t = tRaw <= 0 ? 0 : tRaw >= 1 ? 1 : tRaw;
            const xCenter = px + 0.5;
            const ddX = xCenter - (x0 + sdx * t);
            const ddY = yCenter - (y0 + sdy * t);
            const rad = rad0 + dRad * t;
            const maxR = rad + 0.85;
            const distSq = ddX * ddX + ddY * ddY;
            if (distSq >= maxR * maxR) continue;

            const cx = px >> CHUNK_SHIFT;
            if (cx !== cachedCx) {
              cachedCh = this.getOrCreateChunk(cx, cy);
              cachedCx = cx;
            }
            const ch = cachedCh!;
            const idx = lyOff + (px & CHUNK_MASK);

            const arcU = arcU0 + dArcU * t;
            const prevArc = ch.lastArcU[idx];
            const prevBr = ch.lastBristle[idx];
            const isSamePass = prevArc > -9000 && Math.abs(arcU - prevArc) < selfPassWindow;
            const dstA = ch.a[idx];

            const load = load0 + dLoad * t;
            let baseAlpha: number;
            let grooveCrown: number;
            let effLoadForTooth = load;

            const effR = rad > 0.5 ? rad : 0.5;
            const coreR = effR * 0.62;
            if (distSq <= coreR * coreR) {
              baseAlpha = a0 + dA * t;
              grooveCrown = 1.0;
            } else {
              const normD = Math.sqrt(distSq) / effR;
              const flankRaw = (normD - 0.62) * (1.0 / 0.38);
              const flankT = flankRaw <= 0 ? 0 : flankRaw >= 1 ? 1 : flankRaw;
              const coreEnv = 1.0 - flankT * flankT * (3.0 - 2.0 * flankT);
              baseAlpha = (a0 + dA * t) * coreEnv;
              grooveCrown = 0.55 + 0.45 * coreEnv;
              effLoadForTooth = load * (0.28 + 0.72 * coreEnv);
            }
            if (baseAlpha <= 0.002) continue;

            const rawH = h0 + dH * t;
            // Tight conservative same-pass early-out BEFORE sampling canvas tooth!
            if (isSamePass && dstA >= baseAlpha && ch.height[idx] >= rawH * grooveCrown) {
              ch.lastArcU[idx] = arcU;
              continue;
            }

            const rawToothByte = hasStaticGrain ? ch.tooth[idx] : 0;
            let hCanvas = rawToothByte > 0 ? (rawToothByte - 1) * (1.0 / 254.0) : -1;
            if (hCanvas < 0) {
              if (canInlineCanvasLockedGrain && surfaceField) {
                const htx = xCenter * grainTexScale;
                const afx = Math.floor(htx);
                const au = htx - afx;
                const ax0 = afx & SURFACE_TEX_MASK;
                const ax1 = (afx + 1) & SURFACE_TEX_MASK;
                const a00 = surfaceField[rA0 + ax0];
                const a10 = surfaceField[rA0 + ax1];
                const a01 = surfaceField[rA1 + ax0];
                const a11 = surfaceField[rA1 + ax1];
                const top = a00 + (a10 - a00) * au;
                const bot = a01 + (a11 - a01) * au;
                let gVal = (top + (bot - top) * av) * (1.0 / 255.0);
                if (grainInverted) gVal = 1.0 - gVal;
                if (grainBrightnessAdd !== 0) gVal += grainBrightnessAdd;
                if (grainHasContrast) gVal = (gVal - 0.5) * grainContrastFactor + 0.5;
                hCanvas = gVal <= 0 ? 0 : gVal >= 1 ? 1 : gVal;
              } else {
                hCanvas = evaluateMappedSurfaceHeight(
                  this.grainParams,
                  xCenter,
                  yCenter,
                  arcU,
                  acrossV,
                  halfBrushW,
                  segCos,
                  segSin
                );
              }
              ch.tooth[idx] = 1 + ((hCanvas * 254.0 + 0.5) | 0);
            }

            let toothContact = 1.0;
            if (hasGrainOrDry) {
              const cLoad = effLoadForTooth <= 0 ? 0 : effLoadForTooth >= 1 ? 1 : effLoadForTooth;
              const penRaw = (curvedP * 0.5 + cLoad * 0.5) * (0.38 + 0.62 * cLoad) * tiltReduction;
              const penetration = penRaw <= 0 ? 0 : penRaw >= 1 ? 1 : penRaw;
              const cutoff = effectiveDry * (1.0 - penetration * 0.84) * 0.76;
              const ctRaw = (hCanvas - cutoff) * softnessInv;
              const ct = ctRaw <= 0 ? 0 : ctRaw >= 1 ? 1 : ctRaw;
              const smooth = ct * ct * (3.0 - 2.0 * ct);
              const msRaw = grainDepth * (1.0 - penetration * 0.92) + dryBrush * (1.0 - cLoad * 0.94);
              const maskStrength = msRaw <= 0 ? 0 : msRaw >= 1 ? 1 : msRaw;
              toothContact = 1.0 - maskStrength + maskStrength * smooth;
            }

            const srcA = baseAlpha * toothContact;
            if (srcA <= 0.002) continue;

            const strandH = rawH * grooveCrown * (0.45 + 0.55 * toothContact);
            if (isSamePass) {
              if (srcA > dstA) {
                const sr = r0 + dR * t;
                const sg = g0 + dG * t;
                const sb = b0 + dB * t;
                if (prevBr < 0) {
                  ch.r[idx] = sr;
                  ch.g[idx] = sg;
                  ch.b[idx] = sb;
                } else {
                  const fillW = (srcA - dstA) / Math.max(0.001, srcA);
                  const dr = ch.r[idx];
                  const dg = ch.g[idx];
                  const db = ch.b[idx];
                  ch.r[idx] = dr + (sr - dr) * fillW;
                  ch.g[idx] = dg + (sg - dg) * fillW;
                  ch.b[idx] = db + (sb - db) * fillW;
                }
                ch.a[idx] = srcA;
              }
              if (strandH > ch.height[idx]) {
                ch.height[idx] = strandH;
              }
            } else {
              const sr = r0 + dR * t;
              const sg = g0 + dG * t;
              const sb = b0 + dB * t;
              const depositA = srcA * 0.94 >= 1.0 ? 1.0 : srcA * 0.94;
              const outA = depositA + dstA * (1.0 - depositA);
              if (outA > 0.0005) {
                const dr = ch.r[idx];
                const dg = ch.g[idx];
                const db = ch.b[idx];
                if (
                  usePigmentBlend &&
                  dstA > 0.002 &&
                  (sr - dr) * (sr - dr) + (sg - dg) * (sg - dg) + (sb - db) * (sb - db) > 2500
                ) {
                  pigmentMixRgbOut(dr, dg, db, sr, sg, sb, depositA / outA, pigmentStrength, mixScratch);
                  ch.r[idx] = mixScratch.r;
                  ch.g[idx] = mixScratch.g;
                  ch.b[idx] = mixScratch.b;
                } else {
                  const invOut = 1.0 / outA;
                  const dstW = dstA * (1.0 - depositA);
                  ch.r[idx] = (sr * depositA + dr * dstW) * invOut;
                  ch.g[idx] = (sg * depositA + dg * dstW) * invOut;
                  ch.b[idx] = (sb * depositA + db * dstW) * invOut;
                }
                ch.a[idx] = outA;
              }
              ch.height[idx] = ch.height[idx] * (1.0 - depositA * 0.72) + strandH * (0.28 + depositA * 0.72);
              ch.lastBristle[idx] = -1;
            }
            ch.lastArcU[idx] = arcU;
          }
        } else {
          for (let px = rowMinX; px <= rowMaxX; px++, tRaw += dtDx) {
            const t = tRaw <= 0 ? 0 : tRaw >= 1 ? 1 : tRaw;
            const xCenter = px + 0.5;
            const ddX = xCenter - (x0 + sdx * t);
            const ddY = yCenter - (y0 + sdy * t);
            const rad = rad0 + dRad * t;
            const maxR = rad + 0.85;
            const distSq = ddX * ddX + ddY * ddY;
            if (distSq >= maxR * maxR) continue;

            const cx = px >> CHUNK_SHIFT;
            if (cx !== cachedCx) {
              cachedCh = this.getOrCreateChunk(cx, cy);
              cachedCx = cx;
            }
            const ch = cachedCh!;
            const idx = lyOff + (px & CHUNK_MASK);

            const arcU = arcU0 + dArcU * t;
            const prevArc = ch.lastArcU[idx];
            const prevBr = ch.lastBristle[idx];
            const isSamePass = prevArc > -9000 && Math.abs(arcU - prevArc) < selfPassWindow;
            const isSameBristle = isSamePass && prevBr === bristleIdx;

            // Skip exact duplicate trailing endcap of the same continuous bristle
            if (isSameBristle && t === 0) {
              continue;
            }

            const dist = Math.sqrt(distSq);
            const normD = dist / (rad > 0.5 ? rad : 0.5);
            const aaRaw = (dist - (rad - halfEdgeSoft)) * invEdgeSoft;
            const aaEdge = 1.0 - (aaRaw <= 0 ? 0 : aaRaw >= 1 ? 1 : aaRaw);
            const baseAlpha = (a0 + dA * t) * aaEdge;
            if (baseAlpha <= 0.002) continue;

            const lutIdx = normD >= 1.0 ? LUT_STEPS : (normD * LUT_STEPS + 0.5) | 0;
            const grooveCrown = GROOVE_CROWN_LUT[lutIdx];
            const rawH = h0 + dH * t;
            const maxLocalH = rawH * (0.12 + 1.05 * grooveCrown * (0.42 + 0.58 * bristleRelief));
            const dstA = ch.a[idx];

            // Tight per-pixel same-bristle early-out BEFORE tooth sampling & blending!
            if (isSameBristle && dstA >= baseAlpha && ch.height[idx] >= maxLocalH) {
              ch.lastArcU[idx] = arcU;
              continue;
            }

            const troughCarve = TROUGH_CARVE_LUT[lutIdx] * bristleRelief;
            const load = load0 + dLoad * t;

            const rawToothByte = hasStaticGrain ? ch.tooth[idx] : 0;
            let hCanvas = rawToothByte > 0 ? (rawToothByte - 1) * (1.0 / 254.0) : -1;
            if (hCanvas < 0) {
              if (canInlineCanvasLockedGrain && surfaceField) {
                const htx = xCenter * grainTexScale;
                const afx = Math.floor(htx);
                const au = htx - afx;
                const ax0 = afx & SURFACE_TEX_MASK;
                const ax1 = (afx + 1) & SURFACE_TEX_MASK;
                const a00 = surfaceField[rA0 + ax0];
                const a10 = surfaceField[rA0 + ax1];
                const a01 = surfaceField[rA1 + ax0];
                const a11 = surfaceField[rA1 + ax1];
                const top = a00 + (a10 - a00) * au;
                const bot = a01 + (a11 - a01) * au;
                let gVal = (top + (bot - top) * av) * (1.0 / 255.0);
                if (grainInverted) gVal = 1.0 - gVal;
                if (grainBrightnessAdd !== 0) gVal += grainBrightnessAdd;
                if (grainHasContrast) gVal = (gVal - 0.5) * grainContrastFactor + 0.5;
                hCanvas = gVal <= 0 ? 0 : gVal >= 1 ? 1 : gVal;
              } else {
                hCanvas = evaluateMappedSurfaceHeight(
                  this.grainParams,
                  xCenter,
                  yCenter,
                  arcU,
                  acrossV,
                  halfBrushW,
                  segCos,
                  segSin
                );
              }
              ch.tooth[idx] = 1 + ((hCanvas * 254.0 + 0.5) | 0);
            }

            let toothContact = 1.0;
            if (hasGrainOrDry) {
              const cLoad = load <= 0 ? 0 : load >= 1 ? 1 : load;
              const penRaw = (curvedP * 0.5 + cLoad * 0.5) * (0.38 + 0.62 * cLoad) * tiltReduction;
              const penetration = penRaw <= 0 ? 0 : penRaw >= 1 ? 1 : penRaw;
              const cutoff = effectiveDry * (1.0 - penetration * 0.84) * 0.76;
              const ctRaw = (hCanvas - cutoff) * softnessInv;
              const ct = ctRaw <= 0 ? 0 : ctRaw >= 1 ? 1 : ctRaw;
              const smooth = ct * ct * (3.0 - 2.0 * ct);
              const msRaw = grainDepth * (1.0 - penetration * 0.92) + dryBrush * (1.0 - cLoad * 0.94);
              const maskStrength = msRaw <= 0 ? 0 : msRaw >= 1 ? 1 : msRaw;
              toothContact = 1.0 - maskStrength + maskStrength * smooth;
            }

            const srcA = baseAlpha * toothContact;
            if (srcA <= 0.002) continue;

            const strandH = maxLocalH * (0.35 + 0.65 * toothContact);

            if (isSameBristle) {
              if (srcA > dstA) {
                ch.r[idx] = r0 + dR * t;
                ch.g[idx] = g0 + dG * t;
                ch.b[idx] = b0 + dB * t;
                ch.a[idx] = srcA;
              }
              if (strandH > ch.height[idx]) {
                ch.height[idx] = strandH;
              }
            } else if (isSamePass) {
              const sr = r0 + dR * t;
              const sg = g0 + dG * t;
              const sb = b0 + dB * t;
              const overBed = prevBr < 0;
              const maxA = dstA > srcA ? dstA : srcA;
              const minA = dstA < srcA ? dstA : srcA;
              const targetRaw = maxA + minA * (overBed ? 0.35 : 0.25);
              const targetA = targetRaw >= 1.0 ? 1.0 : targetRaw;
              if (targetA > 0.0005) {
                const blendW = overBed
                  ? srcA * 1.15 >= 0.92
                    ? 0.92
                    : srcA * 1.15
                  : srcA / Math.max(0.001, srcA + dstA);
                const dr = ch.r[idx];
                const dg = ch.g[idx];
                const db = ch.b[idx];
                // Over-bed is already the local average of these exact Kubelka-Munk bristles; use
                // full Kubelka-Munk only when distinct contrasting pigments genuinely overlap!
                if (
                  !overBed &&
                  usePigmentBlend &&
                  dstA > 0.002 &&
                  (sr - dr) * (sr - dr) + (sg - dg) * (sg - dg) + (sb - db) * (sb - db) > 2500
                ) {
                  pigmentMixRgbOut(dr, dg, db, sr, sg, sb, blendW, pigmentStrength, mixScratch);
                  ch.r[idx] = mixScratch.r;
                  ch.g[idx] = mixScratch.g;
                  ch.b[idx] = mixScratch.b;
                } else {
                  ch.r[idx] = dr + (sr - dr) * blendW;
                  ch.g[idx] = dg + (sg - dg) * blendW;
                  ch.b[idx] = db + (sb - db) * blendW;
                }
                ch.a[idx] = targetA;
              }
              if (overBed) {
                const curH = ch.height[idx];
                ch.height[idx] =
                  troughCarve > 0.01
                    ? Math.max(curH * (1.0 - troughCarve), strandH)
                    : Math.max(curH, curH * 0.42 + strandH);
                if (grooveCrown > 0.25) ch.lastBristle[idx] = bristleIdx;
              } else {
                if (troughCarve > 0.01 && strandH < ch.height[idx]) {
                  ch.height[idx] *= 1.0 - troughCarve * 0.35;
                } else if (strandH > ch.height[idx]) {
                  ch.height[idx] = strandH;
                  ch.lastBristle[idx] = bristleIdx;
                }
              }
            } else {
              const sr = r0 + dR * t;
              const sg = g0 + dG * t;
              const sb = b0 + dB * t;
              const depositA = srcA * 0.94 >= 1.0 ? 1.0 : srcA * 0.94;
              const outA = depositA + dstA * (1.0 - depositA);
              if (outA > 0.0005) {
                const dr = ch.r[idx];
                const dg = ch.g[idx];
                const db = ch.b[idx];
                if (
                  usePigmentBlend &&
                  dstA > 0.002 &&
                  (sr - dr) * (sr - dr) + (sg - dg) * (sg - dg) + (sb - db) * (sb - db) > 2500
                ) {
                  pigmentMixRgbOut(dr, dg, db, sr, sg, sb, depositA / outA, pigmentStrength, mixScratch);
                  ch.r[idx] = mixScratch.r;
                  ch.g[idx] = mixScratch.g;
                  ch.b[idx] = mixScratch.b;
                } else {
                  const invOut = 1.0 / outA;
                  const dstW = dstA * (1.0 - depositA);
                  ch.r[idx] = (sr * depositA + dr * dstW) * invOut;
                  ch.g[idx] = (sg * depositA + dg * dstW) * invOut;
                  ch.b[idx] = (sb * depositA + db * dstW) * invOut;
                }
                ch.a[idx] = outA;
              }
              ch.height[idx] = ch.height[idx] * (1.0 - depositA * 0.78) + strandH * (0.22 + depositA * 0.85);
              ch.lastBristle[idx] = bristleIdx;
            }
            ch.lastArcU[idx] = arcU;
          }
        }
      }
    }

    if (dMinX < this.minX) this.minX = dMinX;
    if (dMinY < this.minY) this.minY = dMinY;
    if (dMaxX > this.maxX) this.maxX = dMaxX;
    if (dMaxY > this.maxY) this.maxY = dMaxY;

    return { minX: dMinX, minY: dMinY, maxX: dMaxX, maxY: dMaxY };
  }

  /**
   * Shades a rectangular region of the stroke buffer into RGBA `ImageData` applying:
   * - Pre-smoothed Float32 height grid (silky, sculptural oil ridges with zero pixel grit!)
   * - 3D Impasto Relief Lighting (3x3 Sobel normals, directional diffuse, rich chromatic shadows,
   *   2-lobe oil gloss specular, warm studio key lift for dark pigments, and bristle-valley micro-AO)
   * - Canvas weave buried under thick oil and revealed crisply on thin outer fringes / dry-brush
   * - Watercolor paper-valley granulation & wet-edge rim darkening
   */
  public shadeRectToBuffer(
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    outRgba: Uint8ClampedArray
  ): void {
    const impastoOn = this.impasto.enabled && this.impasto.depth > 0.01;
    const impDepth = this.impasto.depth;
    const impGloss = this.impasto.gloss;
    const impContrast = this.impasto.reliefContrast;
    const grainDepth = this.grainParams.grainDepth;
    const granStrength = this.granulation;
    const wetEdgeStrength = this.wetEdge;

    const { lx, ly, lz } = computeImpastoLightVector(
      this.impasto.lightAzimuth,
      this.impasto.lightElevation
    );
    // Blinn-Phong half-vector for view V = (0, 0, 1)
    const hx = lx;
    const hy = ly;
    const hz = lz + 1.0;
    const hLen = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
    const nhx = hx / hLen;
    const nhy = hy / hLen;
    const nhz = hz / hLen;

    const reliefScale = 4.6 + impDepth * 9.2;
    const toothReliefScale = (2.2 + grainDepth * 5.2) * (0.55 + impContrast * 0.65);
    const satinAmp = (0.12 + impGloss * 0.24) * (0.45 + impDepth * 0.6);
    const glossAmp = impGloss * (0.24 + impDepth * 0.44);
    const diffAmp = 0.36 + impContrast * 0.52;
    const keyLiftBase = (0.20 + impGloss * 0.30) * (0.45 + impContrast * 0.55) * 110;
    const satinScale = satinAmp * 124;
    const glossScale = glossAmp * 195;
    const castDarkenScale = 0.30 + impContrast * 0.26;
    const aoScale = 1.0 + impContrast * 1.5;
    const underShadowScale = 0.08 + impDepth * 0.14;
    const shadowScale = 1.55 + impContrast * 1.45;

    // Horizontal directional light unit vector & calibrated raking ray slope for real 3D heightfield cast shadows!
    const horizLen = Math.sqrt(lx * lx + ly * ly) || 1;
    const dlx = lx / horizLen;
    const dly = ly / horizLen;
    const raySlope = (lz / horizLen) * 0.088;

    // Use true 2x-DPI precomputed analytical surface gradients for built-in canvas-locked / random-per-stroke textures
    const canUseAnalyticalToothGrad =
      !this.grainParams.customTex &&
      (this.grainParams.mappingMode === 'canvas-locked' ||
        this.grainParams.mappingMode === 'random-per-stroke');
    const needToothGrid = impastoOn && !canUseAnalyticalToothGrad && grainDepth > 0.01;
    let gradField: SurfaceGradientField | null = null;
    if (impastoOn && canUseAnalyticalToothGrad && grainDepth > 0.01) {
      if (!this.surfaceGradField) {
        this.surfaceGradField = getSurfaceTextureGradField(this.grainParams.surfaceId);
      }
      gradField = this.surfaceGradField;
    }

    // Pre-build dual-frequency Float32 grids (gw x gh with 10px border for 5-tap directional cast shadow reach!)
    const border = impastoOn ? 10 : 2;
    const gw = rw + border * 2;
    const gh = rh + border * 2;
    let smoothPaintH: Float32Array | null = null;
    let rawToothGrid: Float32Array | null = null;
    let minPaintGx = gw;
    let maxPaintGx = -1;
    let minPaintGy = gh;
    let maxPaintGy = -1;

    // Precomputed constant-offset 5-tap cast shadow raymarcher on the already-3x3-smoothed heightfield
    // (5 loads instead of 20 bilinear loads, keeping all shadow params in CPU registers!)
    const tapIdxX0 = Math.round(dlx * 1.2), tapIdxY0 = Math.round(dly * 1.2);
    const tapIdxX1 = Math.round(dlx * 2.5), tapIdxY1 = Math.round(dly * 2.5);
    const tapIdxX2 = Math.round(dlx * 4.0), tapIdxY2 = Math.round(dly * 4.0);
    const tapIdxX3 = Math.round(dlx * 5.8), tapIdxY3 = Math.round(dly * 5.8);
    const tapIdxX4 = Math.round(dlx * 7.8), tapIdxY4 = Math.round(dly * 7.8);
    const off0 = tapIdxY0 * gw + tapIdxX0;
    const off1 = tapIdxY1 * gw + tapIdxX1;
    const off2 = tapIdxY2 * gw + tapIdxX2;
    const off3 = tapIdxY3 * gw + tapIdxX3;
    const off4 = tapIdxY4 * gw + tapIdxX4;
    const sl0 = raySlope * 1.2, fd0 = (1.0 - 1.2 * 0.115) * (1.0 - 1.2 * 0.115) * 1.25;
    const sl1 = raySlope * 2.5, fd1 = (1.0 - 2.5 * 0.115) * (1.0 - 2.5 * 0.115) * 1.25;
    const sl2 = raySlope * 4.0, fd2 = (1.0 - 4.0 * 0.115) * (1.0 - 4.0 * 0.115) * 1.25;
    const sl3 = raySlope * 5.8, fd3 = (1.0 - 5.8 * 0.115) * (1.0 - 5.8 * 0.115) * 1.25;
    const sl4 = raySlope * 7.8, fd4 = (1.0 - 7.8 * 0.115) * (1.0 - 7.8 * 0.115) * 1.25;

    if (impastoOn) {
      const needed = gw * gh;
      if (this.hGridRaw.length < needed) {
        this.hGridRaw = new Float32Array(needed);
        this.hGridTmp = new Float32Array(needed);
        this.hGridSmooth = new Float32Array(needed);
      }
      if (needToothGrid && this.toothGrid.length < needed) {
        this.toothGrid = new Float32Array(needed);
      }
      if (this.rowPaintMinX.length < gh) {
        this.rowPaintMinX = new Int32Array(gh);
        this.rowPaintMaxX = new Int32Array(gh);
        this.smoothRowMinX = new Int32Array(gh);
        this.smoothRowMaxX = new Int32Array(gh);
        this.castRowMinX = new Int32Array(gh);
        this.castRowMaxX = new Int32Array(gh);
      }
      const rawH = this.hGridRaw;
      const tmpH = this.hGridTmp;
      smoothPaintH = this.hGridSmooth;
      rawToothGrid = needToothGrid ? this.toothGrid : null;
      const depthScale = impDepth * 1.75;

      // Stage 1: Single-lookup height extraction with scanline chunk caching & empty-chunk skipping
      for (let gy = 0; gy < gh; gy++) {
        const wy = ry + gy - border;
        const cy = wy >> CHUNK_SHIFT;
        const lyOff = (wy & CHUNK_MASK) << CHUNK_SHIFT;
        const rowOff = gy * gw;
        let cachedCx = -999999;
        let cachedCh: PaintChunk | undefined = undefined;
        let rMin = gw;
        let rMax = -1;
        let gx = 0;
        while (gx < gw) {
          const wx = rx + gx - border;
          const cx = wx >> CHUNK_SHIFT;
          if (cx !== cachedCx) {
            cachedCh = this.getChunk(cx, cy);
            cachedCx = cx;
          }
          if (!cachedCh) {
            const skipLen = CHUNK_SIZE - (wx & CHUNK_MASK);
            const nextGx = gx + skipLen < gw ? gx + skipLen : gw;
            rawH.fill(0, rowOff + gx, rowOff + nextGx);
            if (rawToothGrid) rawToothGrid.fill(0.5, rowOff + gx, rowOff + nextGx);
            gx = nextGx;
            continue;
          }
          const localX = wx & CHUNK_MASK;
          const chunkSpan = CHUNK_SIZE - localX;
          const endGx = gx + chunkSpan < gw ? gx + chunkSpan : gw;
          const chA = cachedCh.a;
          const chH = cachedCh.height;
          const chT = cachedCh.tooth;
          let idx = lyOff + localX;
          if (rawToothGrid) {
            for (let k = gx; k < endGx; k++, idx++) {
              const a = chA[idx];
              const tByte = chT[idx];
              rawToothGrid[rowOff + k] = tByte > 0 ? (tByte - 1) * (1.0 / 254.0) : 0.5;
              if (a <= 0.002) {
                rawH[rowOff + k] = 0;
              } else {
                rawH[rowOff + k] = chH[idx] * depthScale * (a * 1.45 >= 1.0 ? 1.0 : a * 1.45);
                if (k < rMin) rMin = k;
                if (k > rMax) rMax = k;
              }
            }
          } else {
            for (let k = gx; k < endGx; k++, idx++) {
              const a = chA[idx];
              if (a <= 0.002) {
                rawH[rowOff + k] = 0;
              } else {
                rawH[rowOff + k] = chH[idx] * depthScale * (a * 1.45 >= 1.0 ? 1.0 : a * 1.45);
                if (k < rMin) rMin = k;
                if (k > rMax) rMax = k;
              }
            }
          }
          gx = endGx;
        }
        this.rowPaintMinX[gy] = rMin;
        this.rowPaintMaxX[gy] = rMax;
        if (rMax >= rMin) {
          if (rMin < minPaintGx) minPaintGx = rMin;
          if (rMax > maxPaintGx) maxPaintGx = rMax;
          if (gy < minPaintGy) minPaintGy = gy;
          if (gy > maxPaintGy) maxPaintGy = gy;
        }
      }

      // Fast exit when the entire dirty region has zero painted pixels
      if (maxPaintGx < minPaintGx || maxPaintGy < minPaintGy) {
        outRgba.fill(0, 0, rw * rh * 4);
        return;
      }

      // Stage 2: 1 gentle separable pass [0.22, 0.56, 0.22] restricted strictly to painted rows/cols!
      tmpH.fill(0, 0, needed);
      smoothPaintH.fill(0, 0, needed);
      for (let gy = minPaintGy; gy <= maxPaintGy; gy++) {
        const rMin = this.rowPaintMinX[gy];
        const rMax = this.rowPaintMaxX[gy];
        if (rMax < rMin) continue;
        const row = gy * gw;
        if (rMin === 0) tmpH[row] = rawH[row];
        if (rMax === gw - 1) tmpH[row + gw - 1] = rawH[row + gw - 1];
        const gx0 = rMin > 1 ? rMin - 1 : 1;
        const gx1 = rMax < gw - 2 ? rMax + 1 : gw - 2;
        for (let gx = gx0; gx <= gx1; gx++) {
          tmpH[row + gx] =
            rawH[row + gx - 1] * 0.22 + rawH[row + gx] * 0.56 + rawH[row + gx + 1] * 0.22;
        }
      }
      const vMinGy = minPaintGy > 1 ? minPaintGy - 1 : 1;
      const vMaxGy = maxPaintGy < gh - 2 ? maxPaintGy + 1 : gh - 2;
      if (minPaintGy === 0) {
        const gx0 = minPaintGx > 0 ? minPaintGx - 1 : 0;
        const gx1 = maxPaintGx < gw - 1 ? maxPaintGx + 1 : gw - 1;
        for (let gx = gx0; gx <= gx1; gx++) smoothPaintH[gx] = tmpH[gx];
      }
      if (maxPaintGy === gh - 1) {
        const lastRow = (gh - 1) * gw;
        const gx0 = minPaintGx > 0 ? minPaintGx - 1 : 0;
        const gx1 = maxPaintGx < gw - 1 ? maxPaintGx + 1 : gw - 1;
        for (let gx = gx0; gx <= gx1; gx++) smoothPaintH[lastRow + gx] = tmpH[lastRow + gx];
      }
      for (let gy = 0; gy < gh; gy++) {
        let sMin = gw;
        let sMax = -1;
        const a0 = gy > 0 ? this.rowPaintMinX[gy - 1] : gw;
        const b0 = gy > 0 ? this.rowPaintMaxX[gy - 1] : -1;
        const a1 = this.rowPaintMinX[gy];
        const b1 = this.rowPaintMaxX[gy];
        const a2 = gy + 1 < gh ? this.rowPaintMinX[gy + 1] : gw;
        const b2 = gy + 1 < gh ? this.rowPaintMaxX[gy + 1] : -1;
        if (b0 >= a0) { if (a0 < sMin) sMin = a0; if (b0 > sMax) sMax = b0; }
        if (b1 >= a1) { if (a1 < sMin) sMin = a1; if (b1 > sMax) sMax = b1; }
        if (b2 >= a2) { if (a2 < sMin) sMin = a2; if (b2 > sMax) sMax = b2; }
        if (sMax >= sMin) {
          this.smoothRowMinX[gy] = sMin > 0 ? sMin - 1 : 0;
          this.smoothRowMaxX[gy] = sMax + 1 < gw ? sMax + 1 : gw - 1;
        } else {
          this.smoothRowMinX[gy] = gw;
          this.smoothRowMaxX[gy] = -1;
        }
      }
      for (let gy = vMinGy; gy <= vMaxGy; gy++) {
        const sMin = this.smoothRowMinX[gy];
        const sMax = this.smoothRowMaxX[gy];
        if (sMax < sMin) continue;
        const rowU = (gy - 1) * gw;
        const rowC = gy * gw;
        const rowD = (gy + 1) * gw;
        for (let gx = sMin; gx <= sMax; gx++) {
          smoothPaintH[rowC + gx] =
            tmpH[rowU + gx] * 0.22 + tmpH[rowC + gx] * 0.56 + tmpH[rowD + gx] * 0.22;
        }
      }

      // Compute exact tight per-row X bounds where bare canvas can receive a directional cast shadow
      if (impDepth > 0.25) {
        const sMinArr = this.smoothRowMinX;
        const sMaxArr = this.smoothRowMaxX;
        for (let gy = border; gy < border + rh; gy++) {
          let cMin = gw;
          let cMax = -1;
          for (let k = 0; k < 5; k++) {
            const dyK = k === 0 ? tapIdxY0 : k === 1 ? tapIdxY1 : k === 2 ? tapIdxY2 : k === 3 ? tapIdxY3 : tapIdxY4;
            const dxK = k === 0 ? tapIdxX0 : k === 1 ? tapIdxX1 : k === 2 ? tapIdxX2 : k === 3 ? tapIdxX3 : tapIdxX4;
            const sy = gy + dyK;
            const lo = sMinArr[sy];
            const hi = sMaxArr[sy];
            if (hi >= lo) {
              const a = lo - dxK;
              const b = hi - dxK;
              if (a < cMin) cMin = a;
              if (b > cMax) cMax = b;
            }
          }
          this.castRowMinX[gy] = cMin;
          this.castRowMaxX[gy] = cMax;
        }
      }
    }

    const canCastOnCanvas = impastoOn && impDepth > 0.25;
    const satinLut = this.satinSpecLut;
    const glossLut = this.glossSpecLut;
    const gradGxTable = gradField ? gradField.gx : null;
    const gradGyTable = gradField ? gradField.gy : null;
    const gradUnitScale = gradField ? gradField.scaleToUnit * 2.2 * (this.grainParams.inverted ? -1 : 1) : 0;
    const gradInvScale = SURFACE_TEXELS_PER_PX * this.grainInvScale;
    const isRandomPerStroke = this.grainParams.mappingMode === 'random-per-stroke';
    const hasGrainRot = this.hasGrainRot;
    const grainRotCos = this.grainRotCos;
    const grainRotSin = this.grainRotSin;
    const strokeCos = this.grainParams.strokeCos;
    const strokeSin = this.grainParams.strokeSin;
    const strokeOffX = this.grainParams.strokeOffsetX;
    const strokeOffY = this.grainParams.strokeOffsetY;

    for (let y = 0; y < rh; y++) {
      const wy = ry + y;
      const cy = wy >> CHUNK_SHIFT;
      const localY = wy & CHUNK_MASK;
      const lyOff = localY << CHUNK_SHIFT;
      const rowOut = y * rw * 4;
      const gyIdx = y + border;
      const gRowU = (gyIdx - 1) * gw;
      const gRowC = gyIdx * gw;
      const gRowD = (gyIdx + 1) * gw;

      let xStart = 0;
      let xEnd = rw - 1;
      let rowCastMinGx = gw;
      let rowCastMaxGx = -1;
      if (impastoOn) {
        const pMin = this.rowPaintMinX[gyIdx];
        const pMax = this.rowPaintMaxX[gyIdx];
        if (canCastOnCanvas) {
          rowCastMinGx = this.castRowMinX[gyIdx];
          rowCastMaxGx = this.castRowMaxX[gyIdx];
        }
        const combMinGx = pMin < rowCastMinGx ? pMin : rowCastMinGx;
        const combMaxGx = pMax > rowCastMaxGx ? pMax : rowCastMaxGx;
        xStart = combMinGx - border;
        if (xStart < 0) xStart = 0;
        xEnd = combMaxGx - border;
        if (xEnd >= rw) xEnd = rw - 1;
        if (xEnd < xStart) {
          outRgba.fill(0, rowOut, rowOut + rw * 4);
          continue;
        }
        if (xStart > 0) {
          outRgba.fill(0, rowOut, rowOut + xStart * 4);
        }
        if (xEnd < rw - 1) {
          outRgba.fill(0, rowOut + (xEnd + 1) * 4, rowOut + rw * 4);
        }
      }

      const canFastWetY = wetEdgeStrength > 0.01 && localY >= 2 && localY <= CHUNK_MASK - 2;
      let cachedCx = -999999;
      let cachedCh: PaintChunk | undefined = undefined;

      for (let x = xStart; x <= xEnd; x++) {
        const wx = rx + x;
        const cx = wx >> CHUNK_SHIFT;
        if (cx !== cachedCx) {
          cachedCh = this.getChunk(cx, cy);
          cachedCx = cx;
        }
        const ch = cachedCh;
        const outIdx = rowOut + x * 4;
        const gxIdx = x + border;

        const localX = wx & CHUNK_MASK;
        const idx = ch ? lyOff + localX : -1;
        let alpha = ch ? ch.a[idx] : 0;

        // Bare canvas / lower-layer pixel: check if a genuinely thick impasto ridge casts a subtle shadow
        if (alpha <= 0.003) {
          if (
            canCastOnCanvas &&
            smoothPaintH &&
            gxIdx >= rowCastMinGx &&
            gxIdx <= rowCastMaxGx
          ) {
            const cIdx = gRowC + gxIdx;
            let maxOcc = 0;
            let occ = smoothPaintH[cIdx + off0] - sl0;
            if (occ > 0) { const s0 = occ * fd0; if (s0 > maxOcc) maxOcc = s0; }
            occ = smoothPaintH[cIdx + off1] - sl1;
            if (occ > 0) { const s1 = occ * fd1; if (s1 > maxOcc) maxOcc = s1; }
            occ = smoothPaintH[cIdx + off2] - sl2;
            if (occ > 0) { const s2 = occ * fd2; if (s2 > maxOcc) maxOcc = s2; }
            occ = smoothPaintH[cIdx + off3] - sl3;
            if (occ > 0) { const s3 = occ * fd3; if (s3 > maxOcc) maxOcc = s3; }
            occ = smoothPaintH[cIdx + off4] - sl4;
            if (occ > 0) { const s4 = occ * fd4; if (s4 > maxOcc) maxOcc = s4; }
            const castS = maxOcc * shadowScale >= 1.0 ? 1.0 : maxOcc * shadowScale;
            if (castS > 0.08) {
              const cPow = POW_135_LUT[(castS * LUT_STEPS + 0.5) | 0];
              const shadowAlpha = cPow * underShadowScale > 0.18 ? 0.18 : cPow * underShadowScale;
              outRgba[outIdx] = 26;
              outRgba[outIdx + 1] = 22;
              outRgba[outIdx + 2] = 34;
              outRgba[outIdx + 3] = (shadowAlpha * 255 + 0.5) | 0;
              continue;
            }
          }
          outRgba[outIdx] = 0;
          outRgba[outIdx + 1] = 0;
          outRgba[outIdx + 2] = 0;
          outRgba[outIdx + 3] = 0;
          continue;
        }

        let r = ch!.r[idx];
        let g = ch!.g[idx];
        let b = ch!.b[idx];
        const rawToothByte = ch!.tooth[idx];
        const tooth = rawToothByte > 0 ? (rawToothByte - 1) * (1.0 / 254.0) : 0.5;
        const hp = ch!.height[idx];

        // Watercolor granulation: pigment particles settle into recessed paper valleys
        if (granStrength > 0.01) {
          const valley = 1.0 - tooth;
          const granDark = 1.0 - valley * granStrength * 0.34;
          r *= granDark;
          g *= granDark;
          b *= granDark;
          const ga = alpha * (0.82 + valley * granStrength * 0.42);
          alpha = ga > 1.0 ? 1.0 : ga;
        }

        // Watercolor wet-edge rim pooling at paint-alpha transition boundaries (zero-alloc in-chunk fast path!)
        if (wetEdgeStrength > 0.01) {
          let aL: number, aR: number, aU: number, aD: number;
          if (canFastWetY && localX >= 2 && localX <= CHUNK_MASK - 2) {
            const chA = ch!.a;
            aL = chA[idx - 2];
            aR = chA[idx + 2];
            aU = chA[idx - WET_EDGE_Y_STRIDE];
            aD = chA[idx + WET_EDGE_Y_STRIDE];
          } else {
            aL = this.sampleAccumAlpha(wx - 2, wy);
            aR = this.sampleAccumAlpha(wx + 2, wy);
            aU = this.sampleAccumAlpha(wx, wy - 2);
            aD = this.sampleAccumAlpha(wx, wy + 2);
          }
          const avgNeighbor = (aL + aR + aU + aD) * 0.25;
          const rim = (alpha - avgNeighbor) * 2.5;
          if (rim > 0.02) {
            const rimDarkRaw = 1.0 - rim * wetEdgeStrength * 0.42;
            const rimDark = rimDarkRaw < 0.45 ? 0.45 : rimDarkRaw;
            r *= rimDark;
            g *= rimDark;
            b *= rimDark;
            const wa = alpha * (1.0 + rim * wetEdgeStrength * 0.55);
            alpha = wa > 1.0 ? 1.0 : wa;
          }
        }

        // 3D Sculptural Impasto Relief + 2x-DPI Analytical Canvas Weave Normals + Unrolled 5-Tap Cast Shadows!
        if (impastoOn && smoothPaintH) {
          const cIdx = gRowC + gxIdx;
          const hTL = smoothPaintH[gRowU + gxIdx - 1];
          const hT  = smoothPaintH[gRowU + gxIdx];
          const hTR = smoothPaintH[gRowU + gxIdx + 1];
          const hL  = smoothPaintH[cIdx - 1];
          const hC  = smoothPaintH[cIdx];
          const hR  = smoothPaintH[cIdx + 1];
          const hBL = smoothPaintH[gRowD + gxIdx - 1];
          const hB  = smoothPaintH[gRowD + gxIdx];
          const hBR = smoothPaintH[gRowD + gxIdx + 1];

          // Macro sculptural oil paint gradients
          const gxPaint = (hTR + 2 * hR + hBR) - (hTL + 2 * hL + hBL);
          const gyPaint = (hBL + 2 * hB + hBR) - (hTL + 2 * hT + hTR);

          // True 2x-DPI analytical surface weave micro-normals (precomputed Int8 gradient table!)
          const paintCover = hp * 1.22 >= 1.0 ? 1.0 : hp * 1.22;
          const weaveWeight = (POW_145_INV_LUT[(paintCover * LUT_STEPS + 0.5) | 0] * 0.85 + 0.14) * grainDepth;
          let gxTooth = 0;
          let gyTooth = 0;
          if (weaveWeight > 0.01) {
            if (gradGxTable && gradGyTable) {
              let sx = wx + 0.5;
              let sy = wy + 0.5;
              if (isRandomPerStroke) {
                const rxp = sx * strokeCos - sy * strokeSin + strokeOffX;
                const ryp = sx * strokeSin + sy * strokeCos + strokeOffY;
                sx = rxp;
                sy = ryp;
              }
              let px = sx * gradInvScale;
              let py = sy * gradInvScale;
              if (hasGrainRot) {
                const rpx = px * grainRotCos - py * grainRotSin;
                const rpy = px * grainRotSin + py * grainRotCos;
                px = rpx;
                py = rpy;
              }
              const gxIdx2x = Math.floor(px + 0.5) & SURFACE_TEX_MASK;
              const gyIdx2x = Math.floor(py + 0.5) & SURFACE_TEX_MASK;
              const gIdx = gyIdx2x * SURFACE_TEXTURE_SIZE + gxIdx2x;
              const dU = gradGxTable[gIdx];
              const dV = gradGyTable[gIdx];

              const mult = weaveWeight * gradUnitScale;
              if (hasGrainRot) {
                gxTooth = (dU * grainRotCos + dV * grainRotSin) * mult;
                gyTooth = (-dU * grainRotSin + dV * grainRotCos) * mult;
              } else {
                gxTooth = dU * mult;
                gyTooth = dV * mult;
              }
            } else if (rawToothGrid) {
              const rawH = this.hGridRaw;
              const tC = rawToothGrid[cIdx];
              const tL = rawH[cIdx - 1] > 0.0001 ? rawToothGrid[cIdx - 1] : tC;
              const tR = rawH[cIdx + 1] > 0.0001 ? rawToothGrid[cIdx + 1] : tC;
              const tU = rawH[gRowU + gxIdx] > 0.0001 ? rawToothGrid[gRowU + gxIdx] : tC;
              const tD = rawH[gRowD + gxIdx] > 0.0001 ? rawToothGrid[gRowD + gxIdx] : tC;
              gxTooth = (tR - tL) * weaveWeight;
              gyTooth = (tD - tU) * weaveWeight;
            }
          }

          const nx = -(gxPaint * reliefScale + gxTooth * toothReliefScale);
          const ny = -(gyPaint * reliefScale + gyTooth * toothReliefScale);
          const invNLen = 1.0 / Math.sqrt(nx * nx + ny * ny + 1.0);
          const nnx = nx * invNLen;
          const nny = ny * invNLen;
          const nnz = invNLen;

          const gradMag =
            Math.sqrt(gxPaint * gxPaint + gyPaint * gyPaint) +
            (gxTooth !== 0 || gyTooth !== 0 ? Math.sqrt(gxTooth * gxTooth + gyTooth * gyTooth) * 0.45 : 0);
          const slopeMask = gradMag * 2.8 >= 1.0 ? 1.0 : gradMag * 2.8;

          // Centered directional diffuse: flat paint (0,0,1) produces delta=0 (preserves true pigment hue!)
          const nDotL = nnx * lx + nny * ly + nnz * lz;
          const rawDiff = nDotL - lz;
          const diffuseDelta = rawDiff * diffAmp;

          // Real directional 3D cast self-shadow from neighboring taller bristle ridges (5-load unrolled)!
          let maxOcc = 0;
          let occ = smoothPaintH[cIdx + off0] - (hC + sl0);
          if (occ > 0) { const s0 = occ * fd0; if (s0 > maxOcc) maxOcc = s0; }
          occ = smoothPaintH[cIdx + off1] - (hC + sl1);
          if (occ > 0) { const s1 = occ * fd1; if (s1 > maxOcc) maxOcc = s1; }
          occ = smoothPaintH[cIdx + off2] - (hC + sl2);
          if (occ > 0) { const s2 = occ * fd2; if (s2 > maxOcc) maxOcc = s2; }
          occ = smoothPaintH[cIdx + off3] - (hC + sl3);
          if (occ > 0) { const s3 = occ * fd3; if (s3 > maxOcc) maxOcc = s3; }
          occ = smoothPaintH[cIdx + off4] - (hC + sl4);
          if (occ > 0) { const s4 = occ * fd4; if (s4 > maxOcc) maxOcc = s4; }
          const castShadow = maxOcc * shadowScale >= 1.0 ? 1.0 : maxOcc * shadowScale;
          const castDarken = castShadow * castDarkenScale;

          // Deep bristle-valley micro-AO + crisp micro-interstice weave AO
          const avgH = (hT + hB + hL + hR + (hTL + hTR + hBL + hBR) * 0.5) * (1.0 / 6.0);
          const concavity = avgH > hC ? avgH - hC : 0;
          const weaveCreviceAO = (1.0 - tooth) * weaveWeight * 0.14;
          const baseLum = (r * 0.299 + g * 0.587 + b * 0.114) * (1.0 / 255.0);
          // Physical oil subsurface scattering: light translucent pigments hold rich luminous shadows!
          const sssFloor = 0.44 + baseLum * 0.18;
          const concAo = concavity * aoScale;
          const ao = (concAo > 0.28 ? 0.28 : concAo) + weaveCreviceAO;

          const shadeRaw = 1.0 + diffuseDelta - ao - castDarken;
          const shadeMult = shadeRaw < sssFloor ? sssFloor : shadeRaw > 1.28 ? 1.28 : shadeRaw;

          // Chromatic richness in shadows: real oil crevices & cast shadows deepen in chroma instead of muddying!
          const shadowAmt = 1.0 - shadeMult;
          if (shadowAmt > 0.02) {
            const lum = r * 0.299 + g * 0.587 + b * 0.114;
            const satBoost = 1.0 + shadowAmt * 0.50;
            const nr = lum + (r - lum) * satBoost;
            const ng = lum + (g - lum) * satBoost;
            const nb = lum + (b - lum) * satBoost;
            r = nr <= 0 ? 0 : nr >= 255 ? 255 : nr;
            g = ng <= 0 ? 0 : ng >= 255 ? 255 : ng;
            b = nb <= 0 ? 0 : nb >= 255 ? 255 : nb;
          }

          // Physically suppress specular reflections inside real directional cast shadows!
          const specVisRaw = 1.0 - castShadow * 0.88;
          const specVis = specVisRaw < 0.06 ? 0.06 : specVisRaw;
          const oilThickRaw = 0.24 + hp * 1.15;
          const oilThicknessMask = (oilThickRaw > 1.0 ? 1.0 : oilThickRaw) * specVis;

          // Adaptive sheen: dark/black oil gets crisp sculptural studio sheen; bright oil gets soft creamy luster!
          const darkSheenBoost = 1.55 - baseLum * 0.94;
          const specFactor = slopeMask * oilThicknessMask * darkSheenBoost;
          const keyLift = rawDiff > 0 ? rawDiff * specFactor * keyLiftBase : 0;

          // Two-lobe oil sheen (broad satin wrap + crisp glossy crest catchlights) via precomputed LUTs!
          const nDotH = nnx * nhx + nny * nhy + nnz * nhz;
          let totalSpec = keyLift;
          if (nDotH > 0 && satinLut && glossLut) {
            const nhPos = nDotH >= 1.0 ? LUT_STEPS : nDotH * LUT_STEPS;
            const nhI = nhPos | 0;
            const nhF = nhPos - nhI;
            const sPow = nhI >= LUT_STEPS ? satinLut[LUT_STEPS] : satinLut[nhI] + (satinLut[nhI + 1] - satinLut[nhI]) * nhF;
            const gPow = nhI >= LUT_STEPS ? glossLut[LUT_STEPS] : glossLut[nhI] + (glossLut[nhI + 1] - glossLut[nhI]) * nhF;
            totalSpec += (sPow * satinScale + gPow * glossScale) * specFactor;
          }

          // Warm studio light tint on highlights (#fffbf2) + rich sculpted shadows
          const fr = r * shadeMult + totalSpec;
          const fg = g * shadeMult + totalSpec * 0.985;
          const fb = b * shadeMult + totalSpec * 0.955;
          r = fr <= 0 ? 0 : fr >= 255 ? 255 : fr;
          g = fg <= 0 ? 0 : fg >= 255 ? 255 : fg;
          b = fb <= 0 ? 0 : fb >= 255 ? 255 : fb;

          // Subtle under-edge cast shadow only on thick impasto ridges (never darkens thin blended edges)
          if (alpha < 0.98 && impDepth > 0.25 && castShadow > 0.08) {
            const cPow = POW_135_LUT[(castShadow * LUT_STEPS + 0.5) | 0];
            const underShadowA = cPow * underShadowScale > 0.18 ? 0.18 : cPow * underShadowScale;
            const outA = alpha + underShadowA * (1.0 - alpha);
            if (outA > 0.001) {
              const invOut = 1.0 / outA;
              const bgW = underShadowA * (1.0 - alpha);
              r = (r * alpha + 26 * bgW) * invOut;
              g = (g * alpha + 22 * bgW) * invOut;
              b = (b * alpha + 34 * bgW) * invOut;
              alpha = outA;
            }
          }
        }

        outRgba[outIdx] = r <= 0 ? 0 : r >= 255 ? 255 : (r + 0.5) | 0;
        outRgba[outIdx + 1] = g <= 0 ? 0 : g >= 255 ? 255 : (g + 0.5) | 0;
        outRgba[outIdx + 2] = b <= 0 ? 0 : b >= 255 ? 255 : (b + 0.5) | 0;
        outRgba[outIdx + 3] = alpha <= 0 ? 0 : alpha >= 1 ? 255 : (alpha * 255 + 0.5) | 0;
      }
    }
  }

  /**
   * Blits a shaded dirty region onto a target Canvas2D context using full Float32 height
   * precision so live draft rendering and pointer-up tile commits are 100% pixel-identical
   * with zero 8-bit height banding and zero clip seams.
   */
  public flushDirtyRectToContext(
    ctx: CanvasRenderingContext2D,
    dirty: { minX: number; minY: number; maxX: number; maxY: number },
    replaceRegion: boolean = false,
    opacity: number = 1.0,
    compositeOp: GlobalCompositeOperation = 'source-over'
  ): void {
    // Expand by 11px when impasto cast shadows are active so 9.6px directional drop shadows never clip!
    const impastoOn = this.impasto.enabled && this.impasto.depth > 0.01;
    const pad = impastoOn ? 11 : this.wetEdge > 0.01 ? 4 : 3;
    const rx = Math.floor(dirty.minX) - pad;
    const ry = Math.floor(dirty.minY) - pad;
    const rw = Math.ceil(dirty.maxX) + pad - rx;
    const rh = Math.ceil(dirty.maxY) + pad - ry;
    if (rw <= 0 || rh <= 0) return;

    if (typeof document === 'undefined') return;
    if (!pooledScratchCanvas || pooledScratchDoc !== document) {
      pooledScratchDoc = document;
      pooledScratchCanvas = document.createElement('canvas');
      pooledScratchCanvas.width = 512;
      pooledScratchCanvas.height = 512;
      pooledScratchCtx = pooledScratchCanvas.getContext('2d');
    }
    if (!pooledScratchCanvas || !pooledScratchCtx) return;

    if (pooledScratchCanvas.width < rw || pooledScratchCanvas.height < rh) {
      const nextW = Math.max(pooledScratchCanvas.width, Math.ceil(rw / 256) * 256);
      const nextH = Math.max(pooledScratchCanvas.height, Math.ceil(rh / 256) * 256);
      pooledScratchCanvas.width = nextW;
      pooledScratchCanvas.height = nextH;
    }

    const byteLen = rw * rh * 4;
    let imgData: ImageData;
    if (typeof ImageData === 'function') {
      if (pooledRgbaBuf.length < byteLen) {
        pooledRgbaBuf = new Uint8ClampedArray(Math.max(byteLen, pooledRgbaBuf.length * 2, 512 * 512 * 4));
      }
      imgData = new ImageData(pooledRgbaBuf.subarray(0, byteLen), rw, rh);
    } else {
      imgData = pooledScratchCtx.createImageData(rw, rh);
    }
    this.shadeRectToBuffer(rx, ry, rw, rh, imgData.data);
    pooledScratchCtx.putImageData(imgData, 0, 0);

    ctx.save();
    if (replaceRegion) {
      ctx.clearRect(rx, ry, rw, rh);
    }
    ctx.globalCompositeOperation = compositeOp;
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
    ctx.drawImage(pooledScratchCanvas, 0, 0, rw, rh, rx, ry, rw, rh);
    ctx.restore();
  }

  public stampInitialPoint(
    ctx: CanvasRenderingContext2D,
    pt: Point,
    sampler?: LayerPixelSampler,
    replaceRegion: boolean = true
  ): void {
    // Anchor the bristle frame without emitting an arbitrarily-oriented start bar (zero detached stub!)
    this.pendingTapPoint = pt;
    this.hasEmittedSegment = false;
    const batch = this.engine.emitInitialStamp(pt, sampler, undefined, false);
    const dirty = this.rasterizeBatch(batch);
    if (dirty) {
      this.flushDirtyRectToContext(ctx, dirty, replaceRegion, 1.0, 'source-over');
    }
  }

  public flushPendingTapIfNeeded(sampler?: LayerPixelSampler): void {
    if (!this.hasEmittedSegment && this.pendingTapPoint) {
      const tapBatch = this.engine.emitInitialStamp(this.pendingTapPoint, sampler, undefined, true);
      this.rasterizeBatch(tapBatch);
      this.pendingTapPoint = null;
    }
  }

  /**
   * Rasterizes a cubic segment into sparse RGBA+Height chunks and accumulates its dirty bounds
   * for deferred single-pass per-frame shading (`flushPendingDirtyToContext`).
   */
  public appendCubicSegment(
    p0: Point,
    c1: Point,
    c2: Point,
    p3: Point,
    sampler?: LayerPixelSampler
  ): { minX: number; minY: number; maxX: number; maxY: number } | null {
    this.hasEmittedSegment = true;
    this.pendingTapPoint = null;
    const batch = this.engine.emitCubicSegment(p0, c1, c2, p3, sampler);
    const dirty = this.rasterizeBatch(batch);
    if (dirty) {
      if (dirty.minX < this.pendingDirtyMinX) this.pendingDirtyMinX = dirty.minX;
      if (dirty.minY < this.pendingDirtyMinY) this.pendingDirtyMinY = dirty.minY;
      if (dirty.maxX > this.pendingDirtyMaxX) this.pendingDirtyMaxX = dirty.maxX;
      if (dirty.maxY > this.pendingDirtyMaxY) this.pendingDirtyMaxY = dirty.maxY;
    }
    return dirty;
  }

  /**
   * Shades and blits all segments accumulated since the previous frame flush in ONE pass.
   */
  public flushPendingDirtyToContext(
    ctx: CanvasRenderingContext2D,
    replaceRegion: boolean = true
  ): { minX: number; minY: number; maxX: number; maxY: number } | null {
    if (
      !Number.isFinite(this.pendingDirtyMinX) ||
      !Number.isFinite(this.pendingDirtyMaxX) ||
      this.pendingDirtyMaxX < this.pendingDirtyMinX
    ) {
      return null;
    }
    const dirty = {
      minX: this.pendingDirtyMinX,
      minY: this.pendingDirtyMinY,
      maxX: this.pendingDirtyMaxX,
      maxY: this.pendingDirtyMaxY,
    };
    this.pendingDirtyMinX = Infinity;
    this.pendingDirtyMinY = Infinity;
    this.pendingDirtyMaxX = -Infinity;
    this.pendingDirtyMaxY = -Infinity;
    this.flushDirtyRectToContext(ctx, dirty, replaceRegion, 1.0, 'source-over');
    return dirty;
  }

  public drawCubicSegment(
    ctx: CanvasRenderingContext2D,
    p0: Point,
    c1: Point,
    c2: Point,
    p3: Point,
    sampler?: LayerPixelSampler,
    replaceRegion: boolean = true
  ): void {
    this.appendCubicSegment(p0, c1, c2, p3, sampler);
    this.flushPendingDirtyToContext(ctx, replaceRegion);
  }

  public getDirtyBounds(): { minX: number; minY: number; maxX: number; maxY: number } | null {
    if (!Number.isFinite(this.minX) || !Number.isFinite(this.maxX)) return null;
    return { minX: this.minX, minY: this.minY, maxX: this.maxX, maxY: this.maxY };
  }

  public finishAndDispose(): void {
    this.engine.finishStroke();
    for (const ch of this.chunks.values()) {
      releaseChunk(ch);
    }
    this.chunks.clear();
  }
}

/**
 * Renders an entire completed Natural Paint stroke deterministically onto `ctx`
 * (used by pointer-up bake, Brush Studio scratchpad, brush previews, and headless tests).
 */
export function renderCompleteNaturalPaintStroke(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  settings: BrushSettings,
  strokeColor: string,
  sampler?: LayerPixelSampler,
  opacity: number = 1.0,
  compositeOp: GlobalCompositeOperation = 'source-over',
  strokeSeed: number = 1337
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (!points || points.length === 0) return null;

  let totalLen = 0;
  for (let i = 1; i < points.length; i++) {
    totalLen += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }

  const session = new NaturalPaintStrokeSession(settings, strokeColor, totalLen, strokeSeed);

  let initialDir: { dx: number; dy: number } | undefined;
  if (points.length >= 2) {
    for (let i = 1; i < points.length; i++) {
      const dx = points[i].x - points[0].x;
      const dy = points[i].y - points[0].y;
      if (Math.hypot(dx, dy) > 0.5) {
        initialDir = { dx, dy };
        break;
      }
    }
  }

  // Emit tap dot only for single-point taps; multi-point strokes start cleanly along initialDir!
  const initBatch = session.engine.emitInitialStamp(points[0], sampler, initialDir, !initialDir);
  session.rasterizeBatch(initBatch);

  if (points.length === 2) {
    const p0 = points[0];
    const p1 = points[1];
    const { c1, c2 } = centripetalCatmullRomToBezier(p0, p0, p1, p1);
    const b = session.engine.emitCubicSegment(p0, c1, c2, p1, sampler);
    session.rasterizeBatch(b);
  } else if (points.length >= 3) {
    const first = centripetalCatmullRomToBezier(points[0], points[0], points[1], points[2]);
    session.rasterizeBatch(session.engine.emitCubicSegment(points[0], first.c1, first.c2, points[1], sampler));

    for (let i = 2; i < points.length - 1; i++) {
      const seg = centripetalCatmullRomToBezier(points[i - 2], points[i - 1], points[i], points[i + 1]);
      session.rasterizeBatch(session.engine.emitCubicSegment(points[i - 1], seg.c1, seg.c2, points[i], sampler));
    }

    const n = points.length;
    const last = centripetalCatmullRomToBezier(points[n - 3], points[n - 2], points[n - 1], points[n - 1]);
    session.rasterizeBatch(session.engine.emitCubicSegment(points[n - 2], last.c1, last.c2, points[n - 1], sampler));
  }

  const bounds = session.getDirtyBounds();
  if (bounds) {
    session.flushDirtyRectToContext(ctx, bounds, false, opacity, compositeOp);
  }
  session.finishAndDispose();
  return bounds;
}
