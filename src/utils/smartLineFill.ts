import {
  CanvasDimensions,
  DirtyRect,
  LayerItem,
  Point2D,
  SmartFillReferMode,
  SmartFillTargetMode,
  TileDelta,
} from '../types/editor';
import {
  BYTES_32BIT,
  SparseTileGrid,
  TILE_SIZE,
  TileFormat,
  TileSnapshotEntry,
  pixelToTileCoord,
} from './tileEngine';
import {
  buildCompositedReferenceTile,
  dilateBinaryMask,
  erodeBinaryMask,
  isLayerEffectivelyReferenceInList,
  isLayerEffectivelyVisibleInList,
  parseColorToRgba,
} from './floodFill';

export interface SmartLineFillOptions {
  /** Bridges gaps in line art up to N pixels wide (0–40) via isotropic morphological closing */
  closeGap?: number;
  /** Expands (+1..+20) or shrinks (-20..-1) the filled region in pixels */
  areaScale?: number;
  /** Smooths boundary pixels against anti-aliased line art */
  antiAlias?: boolean;
  /** Optional active selection mask (1/255 = inside selection, 0 = outside) */
  selectionMask?: Uint8Array | null;
  /** When true, only modifies pixels with existing non-zero alpha on the target layer */
  alphaLocked?: boolean;
  /** Fill opacity (0.01 - 1.0) */
  opacity?: number;
}

export interface EncloseAndFillTileParams {
  grid: SparseTileGrid;
  targetLayerId: string;
  layers: LayerItem[];
  dimensions: CanvasDimensions;
  polygon: Point2D[];
  fillColorHex: string;
  tolerance: number;
  referMode?: SmartFillReferMode;
  targetMode?: SmartFillTargetMode;
  targetFormat?: TileFormat;
  options?: SmartLineFillOptions;
}

export interface PaintUnfilledAreaTileParams {
  grid: SparseTileGrid;
  targetLayerId: string;
  layers: LayerItem[];
  dimensions: CanvasDimensions;
  strokePoints: Point2D[];
  brushSize: number;
  fillColorHex: string;
  tolerance: number;
  referMode?: SmartFillReferMode;
  targetFormat?: TileFormat;
  options?: SmartLineFillOptions;
}

export interface SmartLineFillResult {
  dirtyRect: DirtyRect | null;
  modified: boolean;
  tileDeltas: TileDelta[];
}

function isBackgroundLayerId(id: string): boolean {
  return id === 'layer-bg' || id.startsWith('layer-bg');
}

/**
 * O(W*H) L1 (diamond / 45°-oriented) morphological dilation.
 */
function dilateDiamondMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return new Uint8Array(mask);
  const total = width * height;
  const dist = new Int32Array(total);
  const INF = 1000000;
  for (let i = 0; i < total; i++) {
    dist[i] = mask[i] ? 0 : INF;
  }

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      let v = dist[idx];
      if (v === 0) continue;
      if (x > 0) {
        const c = dist[idx - 1] + 1;
        if (c < v) v = c;
      }
      if (y > 0) {
        const c = dist[idx - width] + 1;
        if (c < v) v = c;
      }
      dist[idx] = v;
    }
  }

  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x--) {
      const idx = row + x;
      let v = dist[idx];
      if (v === 0) continue;
      if (x < width - 1) {
        const c = dist[idx + 1] + 1;
        if (c < v) v = c;
      }
      if (y < height - 1) {
        const c = dist[idx + width] + 1;
        if (c < v) v = c;
      }
      dist[idx] = v;
    }
  }

  const out = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (dist[i] <= radius) out[i] = 1;
  }
  return out;
}

/**
 * O(W*H) L1 (diamond / 45°-oriented) morphological erosion.
 * Pixels outside the buffer are treated as 1 so border lines are not eroded away.
 */
function erodeDiamondMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return new Uint8Array(mask);
  const total = width * height;
  const inv = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    inv[i] = mask[i] ? 0 : 1;
  }
  const dilInv = dilateDiamondMask(inv, width, height, radius);
  const out = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    out[i] = dilInv[i] ? 0 : 1;
  }
  return out;
}

/**
 * Isotropic gap closing: union of H/V box closing and 45° diamond closing.
 * Bridges horizontal, vertical, AND diagonal line-art gaps up to `closeGap` pixels
 * without thickening 1px strokes.
 */
function closeLineArtGaps(rawBarrier: Uint8Array, width: number, height: number, closeGap: number): Uint8Array {
  const rBox = Math.max(1, Math.ceil(closeGap / 2));
  const boxClosed = erodeBinaryMask(dilateBinaryMask(rawBarrier, width, height, rBox), width, height, rBox);

  const rDia = Math.max(1, Math.ceil(closeGap * 0.71));
  const diaClosed = erodeDiamondMask(dilateDiamondMask(rawBarrier, width, height, rDia), width, height, rDia);

  const total = width * height;
  const out = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (rawBarrier[i] || boxClosed[i] || diaClosed[i]) {
      out[i] = 1;
    }
  }
  return out;
}

/**
 * Pure JS non-zero winding scanline polygon rasterizer into a tight local mask [bx0..bx0+bw-1] x [by0..by0+bh-1].
 * Deterministic across browser and headless environments, zero DOM canvas allocation, and handles self-intersections cleanly.
 */
export function rasterizePolygonMask(
  polygon: Point2D[],
  bx0: number,
  by0: number,
  bw: number,
  bh: number
): Uint8Array {
  const mask = new Uint8Array(bw * bh);
  const n = polygon.length;
  if (n < 3 || bw <= 0 || bh <= 0) return mask;

  // Pre-extract non-horizontal edges
  const edgeX0: number[] = [];
  const edgeY0: number[] = [];
  const edgeSlope: number[] = [];
  const edgeYMin: number[] = [];
  const edgeYMax: number[] = [];
  const edgeDir: number[] = [];

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const x0 = polygon[j].x;
    const y0 = polygon[j].y;
    const x1 = polygon[i].x;
    const y1 = polygon[i].y;
    if (y0 === y1) continue;
    edgeX0.push(x0);
    edgeY0.push(y0);
    edgeSlope.push((x1 - x0) / (y1 - y0));
    if (y1 > y0) {
      edgeYMin.push(y0);
      edgeYMax.push(y1);
      edgeDir.push(1);
    } else {
      edgeYMin.push(y1);
      edgeYMax.push(y0);
      edgeDir.push(-1);
    }
  }

  const edgeCount = edgeX0.length;
  if (edgeCount === 0) return mask;

  const crossX = new Float64Array(edgeCount);
  const crossDir = new Int8Array(edgeCount);
  const order = new Int32Array(edgeCount);
  const bx1 = bx0 + bw - 1;

  for (let ly = 0; ly < bh; ly++) {
    const py = by0 + ly + 0.5;
    let count = 0;
    for (let e = 0; e < edgeCount; e++) {
      if (py >= edgeYMin[e] && py < edgeYMax[e]) {
        crossX[count] = edgeX0[e] + (py - edgeY0[e]) * edgeSlope[e];
        crossDir[count] = edgeDir[e];
        order[count] = count;
        count++;
      }
    }
    if (count < 2) continue;

    // Insertion sort on crossing indices by X (small count per scanline -> blazing fast)
    for (let i = 1; i < count; i++) {
      const key = order[i];
      const kx = crossX[key];
      let j = i - 1;
      while (j >= 0 && crossX[order[j]] > kx) {
        order[j + 1] = order[j];
        j--;
      }
      order[j + 1] = key;
    }

    const rowOffset = ly * bw;
    let winding = 0;
    for (let k = 0; k < count - 1; k++) {
      const curIdx = order[k];
      winding += crossDir[curIdx];
      if (winding === 0) continue;

      const xStartF = crossX[curIdx];
      const xEndF = crossX[order[k + 1]];
      if (xEndF <= xStartF) continue;

      const startX = Math.max(bx0, Math.ceil(xStartF - 0.5));
      const endX = Math.min(bx1, Math.floor(xEndF - 0.5));
      for (let gx = startX; gx <= endX; gx++) {
        mask[rowOffset + (gx - bx0)] = 1;
      }
    }
  }

  return mask;
}

/**
 * Pure JS capsule-swept polyline rasterizer for Paint Unfilled Area brush strokes.
 * Supports single-click dabs (`points.length === 1`) and continuous multi-segment strokes.
 */
export function rasterizeBrushStrokeMask(
  points: Point2D[],
  radius: number,
  bx0: number,
  by0: number,
  bw: number,
  bh: number
): Uint8Array {
  const mask = new Uint8Array(bw * bh);
  if (points.length === 0 || bw <= 0 || bh <= 0) return mask;

  const r = Math.max(1, radius);
  const rSq = r * r;
  const rPad = Math.ceil(r) + 1;
  const bx1 = bx0 + bw - 1;
  const by1 = by0 + bh - 1;

  if (points.length === 1) {
    const cx = points[0].x;
    const cy = points[0].y;
    const minX = Math.max(bx0, Math.floor(cx - rPad));
    const maxX = Math.min(bx1, Math.ceil(cx + rPad));
    const minY = Math.max(by0, Math.floor(cy - rPad));
    const maxY = Math.min(by1, Math.ceil(cy + rPad));
    for (let gy = minY; gy <= maxY; gy++) {
      const dy = gy + 0.5 - cy;
      const dySq = dy * dy;
      const row = (gy - by0) * bw;
      for (let gx = minX; gx <= maxX; gx++) {
        const dx = gx + 0.5 - cx;
        if (dx * dx + dySq <= rSq) {
          mask[row + (gx - bx0)] = 1;
        }
      }
    }
    return mask;
  }

  for (let i = 0; i < points.length - 1; i++) {
    const ax = points[i].x;
    const ay = points[i].y;
    const bx = points[i + 1].x;
    const by = points[i + 1].y;
    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;

    const minX = Math.max(bx0, Math.floor(Math.min(ax, bx) - rPad));
    const maxX = Math.min(bx1, Math.ceil(Math.max(ax, bx) + rPad));
    const minY = Math.max(by0, Math.floor(Math.min(ay, by) - rPad));
    const maxY = Math.min(by1, Math.ceil(Math.max(ay, by) + rPad));

    for (let gy = minY; gy <= maxY; gy++) {
      const py = gy + 0.5 - ay;
      const row = (gy - by0) * bw;
      for (let gx = minX; gx <= maxX; gx++) {
        const lIdx = row + (gx - bx0);
        if (mask[lIdx]) continue;
        const px = gx + 0.5 - ax;
        let t = 0;
        if (abLenSq > 1e-6) {
          t = (px * abx + py * aby) / abLenSq;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
        }
        const dx = px - t * abx;
        const dy = py - t * aby;
        if (dx * dx + dy * dy <= rSq) {
          mask[lIdx] = 1;
        }
      }
    }
  }

  return mask;
}

/**
 * Resolves the layers that contribute line-art outlines for Smart Line Fill.
 * - `'refer-reference'`: Uses visible Reference layers (and layers inside Reference folders).
 *   Falls back to visible non-paper layers if no Reference layer is designated.
 * - `'refer-all'`: Composites all visible non-paper layers (CSP "Exclude Paper Layer"),
 *   including the background paper layer only when painting directly on it or when no other layer has content.
 * - `'active'`: Returns `null` to indicate sampling directly from `targetLayerId`.
 */
export function resolveSmartFillReferenceLayers(
  layers: LayerItem[],
  targetLayerId: string,
  referMode: SmartFillReferMode,
  grid: SparseTileGrid
): LayerItem[] | null {
  if (referMode === 'active') return null;

  const isPaintableVisible = (l: LayerItem): boolean =>
    isLayerEffectivelyVisibleInList(l, layers) && l.type !== 'folder' && l.type !== 'frame-folder';

  if (referMode === 'refer-reference') {
    const explicitRefs = layers.filter(
      (l) => isPaintableVisible(l) && isLayerEffectivelyReferenceInList(l, layers)
    );
    if (explicitRefs.length > 0) {
      return explicitRefs;
    }
  }

  const allVisible = layers.filter(isPaintableVisible);
  if (isBackgroundLayerId(targetLayerId)) {
    return allVisible;
  }

  const nonBgVisible = allVisible.filter((l) => !isBackgroundLayerId(l.id));
  if (nonBgVisible.some((l) => grid.hasLayerTiles(l.id))) {
    return nonBgVisible;
  }
  return allVisible;
}

/**
 * Reads an RGBA buffer for the local rectangle [bx0..bx0+bw-1] x [by0..by0+bh-1]
 * from either a list of composited reference layers or a single layer in SparseTileGrid.
 */
function readLocalRegionRgba(
  grid: SparseTileGrid,
  refLayers: LayerItem[] | null,
  singleLayerId: string,
  bx0: number,
  by0: number,
  bw: number,
  bh: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(bw * bh * 4);
  const bx1 = bx0 + bw - 1;
  const by1 = by0 + bh - 1;
  const minTx = pixelToTileCoord(bx0, 0);
  const minTy = pixelToTileCoord(by0, 0);
  const maxTx = pixelToTileCoord(bx1, 0);
  const maxTy = pixelToTileCoord(by1, 0);

  for (let ty = minTy; ty <= maxTy; ty++) {
    const tileDocY = ty * TILE_SIZE;
    const startLY = Math.max(0, by0 - tileDocY);
    const endLY = Math.min(TILE_SIZE, by1 - tileDocY + 1);

    for (let tx = minTx; tx <= maxTx; tx++) {
      let tileData: Uint8ClampedArray | null = null;
      if (refLayers) {
        tileData = buildCompositedReferenceTile(grid, refLayers, tx, ty);
      } else {
        const tile = grid.getTile(singleLayerId, tx, ty, 0);
        tileData = tile && tile.data ? grid.getTileAsRGBA(tile) : null;
      }
      if (!tileData) continue;

      const tileDocX = tx * TILE_SIZE;
      const startLX = Math.max(0, bx0 - tileDocX);
      const endLX = Math.min(TILE_SIZE, bx1 - tileDocX + 1);
      const copyPx = endLX - startLX;
      if (copyPx <= 0) continue;
      const rowBytes = copyPx * 4;

      for (let ly = startLY; ly < endLY; ly++) {
        const srcOff = (ly * TILE_SIZE + startLX) * 4;
        const dstOff = ((tileDocY + ly - by0) * bw + (tileDocX + startLX - bx0)) * 4;
        out.set(tileData.subarray(srcOff, srcOff + rowBytes), dstOff);
      }
    }
  }

  return out;
}

/**
 * Estimates the dominant background/paper RGB color on an opaque reference composite
 * by quantizing exterior pixels into 4-bit-per-channel buckets.
 */
function detectOpaqueBackgroundRgb(
  refData: Uint8ClampedArray,
  regionMask: Uint8Array,
  alphaThreshold: number
): [number, number, number] {
  const bucketCounts = new Int32Array(4096);
  const bucketSumR = new Float64Array(4096);
  const bucketSumG = new Float64Array(4096);
  const bucketSumB = new Float64Array(4096);

  const total = regionMask.length;
  let sampleCount = 0;

  // Prefer exterior (!regionMask) pixels first
  for (let i = 0; i < total; i++) {
    if (regionMask[i] !== 0) continue;
    const off = i * 4;
    if (refData[off + 3] <= alphaThreshold) continue;
    const r = refData[off];
    const g = refData[off + 1];
    const b = refData[off + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    bucketCounts[key]++;
    bucketSumR[key] += r;
    bucketSumG[key] += g;
    bucketSumB[key] += b;
    sampleCount++;
  }

  // Fallback to entire local box if lasso/stroke filled the entire box
  if (sampleCount === 0) {
    for (let i = 0; i < total; i++) {
      const off = i * 4;
      if (refData[off + 3] <= alphaThreshold) continue;
      const r = refData[off];
      const g = refData[off + 1];
      const b = refData[off + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      bucketCounts[key]++;
      bucketSumR[key] += r;
      bucketSumG[key] += g;
      bucketSumB[key] += b;
      sampleCount++;
    }
  }

  if (sampleCount === 0) {
    return [255, 255, 255];
  }

  let bestKey = 0;
  let bestCount = -1;
  for (let k = 0; k < 4096; k++) {
    if (bucketCounts[k] > bestCount) {
      bestCount = bucketCounts[k];
      bestKey = k;
    }
  }

  return [
    Math.round(bucketSumR[bestKey] / bestCount),
    Math.round(bucketSumG[bestKey] / bestCount),
    Math.round(bucketSumB[bestKey] / bestCount),
  ];
}

interface CoreSmartFillParams {
  grid: SparseTileGrid;
  targetLayerId: string;
  layers: LayerItem[];
  dimensions: CanvasDimensions;
  bx0: number;
  by0: number;
  bw: number;
  bh: number;
  regionMask: Uint8Array;
  fillColorHex: string;
  tolerance: number;
  referMode: SmartFillReferMode;
  preserveExistingTarget: boolean;
  /** When true on opaque reference canvases, treats near-white paper as the unfilled color */
  opaqueUnfilledIsWhite: boolean;
  targetFormat?: TileFormat;
  options?: SmartLineFillOptions;
}

function runCoreSmartLineFill(params: CoreSmartFillParams): SmartLineFillResult {
  const {
    grid,
    targetLayerId,
    layers,
    dimensions,
    bx0,
    by0,
    bw,
    bh,
    regionMask,
    fillColorHex,
    tolerance,
    referMode,
    preserveExistingTarget,
    opaqueUnfilledIsWhite,
    options,
  } = params;

  const width = dimensions.width;
  const height = dimensions.height;
  const localPixels = bw * bh;
  if (width <= 0 || height <= 0 || bw <= 0 || bh <= 0) {
    return { dirtyRect: null, modified: false, tileDeltas: [] };
  }

  const effectiveOpacity = Math.max(
    0,
    Math.min(1, Number.isFinite(options?.opacity) ? (options?.opacity as number) : 1.0)
  );
  if (effectiveOpacity <= 0.001) {
    return { dirtyRect: null, modified: false, tileDeltas: [] };
  }

  const clampedTol = Math.max(0, Math.min(100, Number.isFinite(tolerance) ? tolerance : 32));
  const closeGap = Math.max(0, Math.min(40, Math.round(options?.closeGap ?? 0)));
  const areaScale = Math.max(-20, Math.min(20, Math.round(options?.areaScale ?? 0)));
  const antiAlias = options?.antiAlias ?? true;
  const alphaLocked = Boolean(options?.alphaLocked);
  const selectionMask =
    options?.selectionMask && options.selectionMask.length === width * height
      ? options.selectionMask
      : null;

  const [fillR, fillG, fillB, fillA] = parseColorToRgba(fillColorHex);
  const isEraseFill = fillA === 0;

  // Gentle alpha threshold for transparent line art (tol=0 -> 0, tol=32 -> 25, tol=100 -> 140)
  // so thin 1-2px tapered anime pen/pencil strokes remain solid barriers instead of leaking.
  const alphaBarrierThreshold =
    clampedTol <= 0 ? 0 : Math.min(140, Math.round(Math.pow(clampedTol / 100, 1.5) * 140));
  const colorTolerance = (clampedTol / 100) * 255;

  // 1. Read local Reference composite & (if needed) Target layer pixels
  const refLayers = resolveSmartFillReferenceLayers(layers, targetLayerId, referMode, grid);
  const refData = readLocalRegionRgba(grid, refLayers, targetLayerId, bx0, by0, bw, bh);

  let targetData: Uint8ClampedArray | null = null;
  if (preserveExistingTarget) {
    targetData =
      refLayers === null
        ? refData
        : readLocalRegionRgba(grid, null, targetLayerId, bx0, by0, bw, bh);
  }

  // 2. Detect transparent-background vs opaque-paper reference composite
  let transparentTotal = 0;
  let opaqueWhiteTotal = 0;
  for (let i = 0; i < localPixels; i++) {
    const off = i * 4;
    const a = refData[off + 3];
    if (a <= alphaBarrierThreshold) {
      transparentTotal++;
    } else if (refData[off] >= 245 && refData[off + 1] >= 245 && refData[off + 2] >= 245) {
      opaqueWhiteTotal++;
    }
  }
  const refIsTransparentBg =
    transparentTotal > 0 &&
    (opaqueWhiteTotal === 0 || transparentTotal >= Math.floor(opaqueWhiteTotal * 0.1));

  // 3. Build rawRefBarrier from reference outlines
  const rawRefBarrier = new Uint8Array(localPixels);
  let bgR = 255;
  let bgG = 255;
  let bgB = 255;

  if (refIsTransparentBg) {
    for (let i = 0; i < localPixels; i++) {
      if (refData[i * 4 + 3] > alphaBarrierThreshold) {
        rawRefBarrier[i] = 1;
      }
    }
  } else {
    if (!opaqueUnfilledIsWhite) {
      [bgR, bgG, bgB] = detectOpaqueBackgroundRgb(refData, regionMask, alphaBarrierThreshold);
    }
    for (let i = 0; i < localPixels; i++) {
      const off = i * 4;
      if (refData[off + 3] <= alphaBarrierThreshold) continue;
      const maxDiff = Math.max(
        Math.abs(refData[off] - bgR),
        Math.abs(refData[off + 1] - bgG),
        Math.abs(refData[off + 2] - bgB)
      );
      if (maxDiff > colorTolerance) {
        rawRefBarrier[i] = 1;
      }
    }
  }

  // 4. Build targetFilledBarrier (protects already-painted regions in Paint Unfilled Area / Unfilled-Only mode)
  let targetFilledBarrier: Uint8Array | null = null;
  if (preserveExistingTarget && targetData) {
    targetFilledBarrier = new Uint8Array(localPixels);
    let targetTransparentCount = 0;
    let targetWhiteCount = 0;
    for (let i = 0; i < localPixels; i++) {
      const off = i * 4;
      const a = targetData[off + 3];
      if (a <= alphaBarrierThreshold) {
        targetTransparentCount++;
      } else if (targetData[off] >= 245 && targetData[off + 1] >= 245 && targetData[off + 2] >= 245) {
        targetWhiteCount++;
      }
    }
    const targetIsOpaqueWhiteBg =
      isBackgroundLayerId(targetLayerId) ||
      (targetTransparentCount === 0 && targetWhiteCount > 0);

    if (targetIsOpaqueWhiteBg) {
      for (let i = 0; i < localPixels; i++) {
        const off = i * 4;
        if (targetData[off + 3] <= alphaBarrierThreshold) continue;
        const maxDiff = Math.max(
          255 - targetData[off],
          255 - targetData[off + 1],
          255 - targetData[off + 2]
        );
        if (maxDiff > colorTolerance) {
          targetFilledBarrier[i] = 1;
        }
      }
    } else {
      for (let i = 0; i < localPixels; i++) {
        if (targetData[i * 4 + 3] > alphaBarrierThreshold) {
          targetFilledBarrier[i] = 1;
        }
      }
    }
  }

  // 5. Apply Close Gap morphological closing strictly to reference outlines (never bridging between outline & existing fill)
  const closedRefBarrier: Uint8Array =
    closeGap > 0 ? closeLineArtGaps(rawRefBarrier, bw, bh, closeGap) : rawRefBarrier;

  // Combine flood-stopping barriers
  const barrier = new Uint8Array(localPixels);
  if (targetFilledBarrier) {
    for (let i = 0; i < localPixels; i++) {
      if (closedRefBarrier[i] || targetFilledBarrier[i]) barrier[i] = 1;
    }
  } else {
    barrier.set(closedRefBarrier);
  }

  // 6. Exterior Flood Fill from all open pixels outside regionMask
  const exterior = new Uint8Array(localPixels);
  const queue = new Int32Array(localPixels);
  let qHead = 0;
  let qTail = 0;

  let hasAnyOutsideSeed = false;
  for (let i = 0; i < localPixels; i++) {
    if (regionMask[i] === 0 && barrier[i] === 0) {
      exterior[i] = 1;
      queue[qTail++] = i;
      hasAnyOutsideSeed = true;
    }
  }

  // Edge case: if lasso/stroke covers 100% of the entire canvas with zero exterior pixels,
  // seed the canvas borders so the open background is still recognized as exterior.
  if (!hasAnyOutsideSeed && bx0 === 0 && by0 === 0 && bw === width && bh === height) {
    for (let lx = 0; lx < bw; lx++) {
      const top = lx;
      if (!barrier[top] && !exterior[top]) {
        exterior[top] = 1;
        queue[qTail++] = top;
      }
      const bot = (bh - 1) * bw + lx;
      if (!barrier[bot] && !exterior[bot]) {
        exterior[bot] = 1;
        queue[qTail++] = bot;
      }
    }
    for (let ly = 1; ly < bh - 1; ly++) {
      const left = ly * bw;
      if (!barrier[left] && !exterior[left]) {
        exterior[left] = 1;
        queue[qTail++] = left;
      }
      const right = left + bw - 1;
      if (!barrier[right] && !exterior[right]) {
        exterior[right] = 1;
        queue[qTail++] = right;
      }
    }
  }

  while (qHead < qTail) {
    const idx = queue[qHead++];
    const lx = idx % bw;
    const ly = (idx - lx) / bw;

    if (lx > 0) {
      const n = idx - 1;
      if (!exterior[n] && !barrier[n]) {
        exterior[n] = 1;
        queue[qTail++] = n;
      }
    }
    if (lx < bw - 1) {
      const n = idx + 1;
      if (!exterior[n] && !barrier[n]) {
        exterior[n] = 1;
        queue[qTail++] = n;
      }
    }
    if (ly > 0) {
      const n = idx - bw;
      if (!exterior[n] && !barrier[n]) {
        exterior[n] = 1;
        queue[qTail++] = n;
      }
    }
    if (ly < bh - 1) {
      const n = idx + bw;
      if (!exterior[n] && !barrier[n]) {
        exterior[n] = 1;
        queue[qTail++] = n;
      }
    }
  }

  // 7. Extract enclosed pixels inside regionMask
  const enclosed = new Uint8Array(localPixels);
  let enclosedCount = 0;
  for (let i = 0; i < localPixels; i++) {
    if (regionMask[i] && !barrier[i] && !exterior[i]) {
      enclosed[i] = 1;
      enclosedCount++;
    }
  }

  // Sharp V-tip corner recovery when closeGap > 0:
  // Pixels blocked ONLY by morphological closing (not actual line art or existing target fill)
  // that do NOT connect to `exterior` are narrow enclosed corners (e.g. acute hair tips), not outer line gaps.
  let gapBridge: Uint8Array | null = null;
  if (closeGap > 0) {
    gapBridge = new Uint8Array(localPixels);
    qHead = 0;
    qTail = 0;

    const isClosingOnly = (idx: number): boolean =>
      closedRefBarrier[idx] !== 0 &&
      rawRefBarrier[idx] === 0 &&
      !(targetFilledBarrier && targetFilledBarrier[idx] !== 0);

    for (let ly = 0; ly < bh; ly++) {
      const row = ly * bw;
      for (let lx = 0; lx < bw; lx++) {
        const idx = row + lx;
        if (!isClosingOnly(idx)) continue;
        const touchesExterior =
          (lx > 0 && exterior[idx - 1] !== 0) ||
          (lx < bw - 1 && exterior[idx + 1] !== 0) ||
          (ly > 0 && exterior[idx - bw] !== 0) ||
          (ly < bh - 1 && exterior[idx + bw] !== 0);
        if (touchesExterior) {
          gapBridge[idx] = 1;
          queue[qTail++] = idx;
        }
      }
    }

    while (qHead < qTail) {
      const idx = queue[qHead++];
      const lx = idx % bw;
      const ly = (idx - lx) / bw;
      if (lx > 0) {
        const n = idx - 1;
        if (!gapBridge[n] && isClosingOnly(n)) {
          gapBridge[n] = 1;
          queue[qTail++] = n;
        }
      }
      if (lx < bw - 1) {
        const n = idx + 1;
        if (!gapBridge[n] && isClosingOnly(n)) {
          gapBridge[n] = 1;
          queue[qTail++] = n;
        }
      }
      if (ly > 0) {
        const n = idx - bw;
        if (!gapBridge[n] && isClosingOnly(n)) {
          gapBridge[n] = 1;
          queue[qTail++] = n;
        }
      }
      if (ly < bh - 1) {
        const n = idx + bw;
        if (!gapBridge[n] && isClosingOnly(n)) {
          gapBridge[n] = 1;
          queue[qTail++] = n;
        }
      }
    }

    for (let i = 0; i < localPixels; i++) {
      if (regionMask[i] && isClosingOnly(i) && !gapBridge[i] && !exterior[i]) {
        enclosed[i] = 1;
        enclosedCount++;
      }
    }
  }

  if (enclosedCount === 0) {
    return { dirtyRect: null, modified: false, tileDeltas: [] };
  }

  // 8. Area Scaling (Expand under line art with centerline + exterior + existing-target guards, or Shrink)
  let finalMask: Uint8Array = enclosed;
  if (areaScale > 0) {
    const getLineStrength = (idx: number): number => {
      const off = idx * 4;
      if (refIsTransparentBg) {
        return refData[off + 3] / 255;
      }
      return (
        Math.max(
          Math.abs(refData[off] - bgR),
          Math.abs(refData[off + 1] - bgG),
          Math.abs(refData[off + 2] - bgB)
        ) / 255
      );
    };

    let frontier: number[] = [];
    for (let ly = 0; ly < bh; ly++) {
      const row = ly * bw;
      for (let lx = 0; lx < bw; lx++) {
        const idx = row + lx;
        if (!finalMask[idx]) continue;
        if (
          (lx > 0 && !finalMask[idx - 1]) ||
          (lx < bw - 1 && !finalMask[idx + 1]) ||
          (ly > 0 && !finalMask[idx - bw]) ||
          (ly < bh - 1 && !finalMask[idx + bw])
        ) {
          frontier.push(idx);
        }
      }
    }

    const dirs = [-1, 1, -bw, bw];
    for (let step = 0; step < areaScale && frontier.length > 0; step++) {
      const nextFrontier: number[] = [];
      for (let i = 0; i < frontier.length; i++) {
        const idx = frontier[i];
        const lx = idx % bw;
        const ly = (idx - lx) / bw;
        const curStrength = getLineStrength(idx);

        for (let d = 0; d < 4; d++) {
          const offset = dirs[d];
          if (offset === -1 && lx === 0) continue;
          if (offset === 1 && lx === bw - 1) continue;
          if (offset === -bw && ly === 0) continue;
          if (offset === bw && ly === bh - 1) continue;

          const nIdx = idx + offset;
          if (finalMask[nIdx]) continue;
          // Never spill into exterior background or across a bridged gap
          if (exterior[nIdx]) continue;
          if (gapBridge && gapBridge[nIdx]) continue;
          // In Paint Unfilled Area / Unfilled-Only mode, never overwrite already-painted target pixels
          if (preserveExistingTarget && targetFilledBarrier && targetFilledBarrier[nIdx]) continue;

          const nStrength = getLineStrength(nIdx);
          // Line-art centerline stop guard: stop once line density peaks and starts dropping
          if (curStrength > 0.55 && nStrength < curStrength - 0.05) {
            continue;
          }

          finalMask[nIdx] = 1;
          nextFrontier.push(nIdx);
        }
      }
      frontier = nextFrontier;
    }
  } else if (areaScale < 0) {
    finalMask = erodeBinaryMask(enclosed, bw, bh, Math.abs(areaScale));
  }

  // Compute tight modified local bounds
  let minLX = bw;
  let maxLX = -1;
  let minLY = bh;
  let maxLY = -1;
  for (let ly = 0; ly < bh; ly++) {
    const row = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      if (finalMask[row + lx]) {
        if (lx < minLX) minLX = lx;
        if (lx > maxLX) maxLX = lx;
        if (ly < minLY) minLY = ly;
        if (ly > maxLY) maxLY = ly;
      }
    }
  }

  if (maxLX < minLX || maxLY < minLY) {
    return { dirtyRect: null, modified: false, tileDeltas: [] };
  }

  if (antiAlias) {
    minLX = Math.max(0, minLX - 1);
    minLY = Math.max(0, minLY - 1);
    maxLX = Math.min(bw - 1, maxLX + 1);
    maxLY = Math.min(bh - 1, maxLY + 1);
  }

  const dirtyMinX = bx0 + minLX;
  const dirtyMinY = by0 + minLY;
  const dirtyMaxX = bx0 + maxLX;
  const dirtyMaxY = by0 + maxLY;

  // 9. Write pixels directly to touched tiles in SparseTileGrid
  const targetFormat = params.targetFormat ?? grid.getLayerFormat(targetLayerId);
  const beforeSnapshot = new Map<string, TileSnapshotEntry>();
  const minTx = pixelToTileCoord(dirtyMinX, 0);
  const minTy = pixelToTileCoord(dirtyMinY, 0);
  const maxTx = pixelToTileCoord(dirtyMaxX, 0);
  const maxTy = pixelToTileCoord(dirtyMaxY, 0);
  const workBuf = new Uint8ClampedArray(BYTES_32BIT);

  const fillColorAlphaNorm = isEraseFill ? 1.0 : fillA / 255;

  for (let ty = minTy; ty <= maxTy; ty++) {
    const tileDocY = ty * TILE_SIZE;
    const startLY = Math.max(0, dirtyMinY - tileDocY);
    const endLY = Math.min(TILE_SIZE, dirtyMaxY - tileDocY + 1);

    for (let tx = minTx; tx <= maxTx; tx++) {
      const tileDocX = tx * TILE_SIZE;
      const startLX = Math.max(0, dirtyMinX - tileDocX);
      const endLX = Math.min(TILE_SIZE, dirtyMaxX - tileDocX + 1);

      const existingTile = grid.getTile(targetLayerId, tx, ty, 0);
      if ((alphaLocked || isEraseFill) && (!existingTile || !existingTile.data)) {
        continue;
      }
      if (existingTile && existingTile.data) {
        workBuf.set(grid.getTileAsRGBA(existingTile));
      } else {
        workBuf.fill(0);
      }

      let tileChanged = false;
      for (let tly = startLY; tly < endLY; tly++) {
        const gy = tileDocY + tly;
        const ly = gy - by0;
        const lRow = ly * bw;
        const tRow = tly * TILE_SIZE;
        const selRow = gy * width;

        for (let tlx = startLX; tlx < endLX; tlx++) {
          const gx = tileDocX + tlx;
          if (selectionMask && selectionMask[selRow + gx] === 0) {
            continue;
          }

          const lx = gx - bx0;
          const lIdx = lRow + lx;
          let cov = 0;

          if (finalMask[lIdx]) {
            cov = 1.0;
          } else if (
            antiAlias &&
            !exterior[lIdx] &&
            !(gapBridge && gapBridge[lIdx]) &&
            !(preserveExistingTarget && targetFilledBarrier && targetFilledBarrier[lIdx])
          ) {
            let filledNeighbors = 0;
            if (lx > 0 && finalMask[lIdx - 1]) filledNeighbors++;
            if (lx < bw - 1 && finalMask[lIdx + 1]) filledNeighbors++;
            if (ly > 0 && finalMask[lIdx - bw]) filledNeighbors++;
            if (ly < bh - 1 && finalMask[lIdx + bw]) filledNeighbors++;
            if (filledNeighbors >= 2) {
              cov = (filledNeighbors / 4) * 0.5;
            }
          }

          if (cov <= 0) continue;

          const off = (tRow + tlx) << 2;
          const srcA = cov * effectiveOpacity * fillColorAlphaNorm;
          if (srcA <= 0.0005) continue;

          if (isEraseFill) {
            const curA = workBuf[off + 3];
            if (curA === 0) continue;
            const nextA = Math.round(curA * (1 - srcA));
            if (nextA === curA) continue;
            workBuf[off + 3] = nextA;
            if (nextA === 0) {
              workBuf[off] = 0;
              workBuf[off + 1] = 0;
              workBuf[off + 2] = 0;
            }
            tileChanged = true;
          } else if (alphaLocked) {
            const dstAlpha = workBuf[off + 3];
            if (dstAlpha === 0) continue;
            const inv = 1 - srcA;
            workBuf[off] = Math.round(fillR * srcA + workBuf[off] * inv);
            workBuf[off + 1] = Math.round(fillG * srcA + workBuf[off + 1] * inv);
            workBuf[off + 2] = Math.round(fillB * srcA + workBuf[off + 2] * inv);
            tileChanged = true;
          } else if (srcA >= 0.999) {
            workBuf[off] = fillR;
            workBuf[off + 1] = fillG;
            workBuf[off + 2] = fillB;
            workBuf[off + 3] = fillA;
            tileChanged = true;
          } else {
            const dstA = workBuf[off + 3] / 255;
            const outA = srcA + dstA * (1 - srcA);
            if (outA > 0) {
              const invOut = 1 / outA;
              const invS = 1 - srcA;
              workBuf[off] = Math.round((fillR * srcA + workBuf[off] * dstA * invS) * invOut);
              workBuf[off + 1] = Math.round((fillG * srcA + workBuf[off + 1] * dstA * invS) * invOut);
              workBuf[off + 2] = Math.round((fillB * srcA + workBuf[off + 2] * dstA * invS) * invOut);
              workBuf[off + 3] = Math.round(outA * 255);
              tileChanged = true;
            }
          }
        }
      }

      if (tileChanged) {
        grid.snapshotSingleTileInto(targetLayerId, tx, ty, beforeSnapshot);
        grid.writeImageData(
          targetLayerId,
          { data: workBuf, width: TILE_SIZE, height: TILE_SIZE },
          tileDocX,
          tileDocY,
          targetFormat,
          true
        );
      }
    }
  }

  const dirtyRect: DirtyRect = {
    x: dirtyMinX,
    y: dirtyMinY,
    width: Math.max(1, dirtyMaxX - dirtyMinX + 1),
    height: Math.max(1, dirtyMaxY - dirtyMinY + 1),
  };
  const tileDeltas = grid.computeDeltasFromSnapshot(beforeSnapshot, targetLayerId, dirtyRect);
  if (tileDeltas.length > 0) {
    grid.notifyChange(true);
  }
  return { dirtyRect, modified: tileDeltas.length > 0, tileDeltas };
}

/**
 * CSP-grade "Enclose and Fill" (Close & Fill):
 * Draw a lasso around a complex outline region (e.g. hair with many small strands),
 * and every closed area inside the Reference layer's outline is filled automatically
 * without affecting the open background or partially enclosed regions.
 */
export function executeEncloseAndFillOnTileGrid(
  params: EncloseAndFillTileParams
): SmartLineFillResult {
  const {
    grid,
    targetLayerId,
    layers,
    dimensions,
    polygon,
    fillColorHex,
    tolerance,
    referMode = 'refer-reference',
    targetMode = 'all-enclosed',
    targetFormat,
    options,
  } = params;

  if (polygon.length < 3 || dimensions.width <= 0 || dimensions.height <= 0) {
    return { dirtyRect: null, modified: false, tileDeltas: [] };
  }

  let minX = polygon[0].x;
  let maxX = polygon[0].x;
  let minY = polygon[0].y;
  let maxY = polygon[0].y;
  for (let i = 1; i < polygon.length; i++) {
    const pt = polygon[i];
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const closeGap = Math.max(0, Math.min(40, Math.round(options?.closeGap ?? 0)));
  const areaScale = Math.max(-20, Math.min(20, Math.round(options?.areaScale ?? 0)));
  const pad = Math.max(closeGap, Math.abs(areaScale)) + 4;

  const bx0 = Math.max(0, Math.floor(minX) - pad);
  const by0 = Math.max(0, Math.floor(minY) - pad);
  const bx1 = Math.min(dimensions.width - 1, Math.ceil(maxX) + pad);
  const by1 = Math.min(dimensions.height - 1, Math.ceil(maxY) + pad);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  if (bw <= 0 || bh <= 0) {
    return { dirtyRect: null, modified: false, tileDeltas: [] };
  }

  const regionMask = rasterizePolygonMask(polygon, bx0, by0, bw, bh);

  return runCoreSmartLineFill({
    grid,
    targetLayerId,
    layers,
    dimensions,
    bx0,
    by0,
    bw,
    bh,
    regionMask,
    fillColorHex,
    tolerance,
    referMode,
    preserveExistingTarget: targetMode === 'unfilled-only',
    opaqueUnfilledIsWhite: false,
    targetFormat,
    options,
  });
}

/**
 * CSP-grade "Paint Unfilled Area":
 * Paint a brush stroke over outlines, tight V-corners, and narrow unfilled crevices.
 * Fills ONLY enclosed unfilled pockets/pixels inside the stroke bounded by line art
 * and existing flat fills — never spilling onto the open background or overwriting already-painted areas.
 */
export function executePaintUnfilledAreaOnTileGrid(
  params: PaintUnfilledAreaTileParams
): SmartLineFillResult {
  const {
    grid,
    targetLayerId,
    layers,
    dimensions,
    strokePoints,
    brushSize,
    fillColorHex,
    tolerance,
    referMode = 'refer-reference',
    targetFormat,
    options,
  } = params;

  if (strokePoints.length === 0 || dimensions.width <= 0 || dimensions.height <= 0) {
    return { dirtyRect: null, modified: false, tileDeltas: [] };
  }

  const radius = Math.max(1, Math.min(150, (Number.isFinite(brushSize) ? brushSize : 24) / 2));

  let minX = strokePoints[0].x;
  let maxX = strokePoints[0].x;
  let minY = strokePoints[0].y;
  let maxY = strokePoints[0].y;
  for (let i = 1; i < strokePoints.length; i++) {
    const pt = strokePoints[i];
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const closeGap = Math.max(0, Math.min(40, Math.round(options?.closeGap ?? 0)));
  const areaScale = Math.max(-20, Math.min(20, Math.round(options?.areaScale ?? 0)));
  const pad = Math.ceil(radius) + Math.max(closeGap, Math.abs(areaScale)) + 4;

  const bx0 = Math.max(0, Math.floor(minX) - pad);
  const by0 = Math.max(0, Math.floor(minY) - pad);
  const bx1 = Math.min(dimensions.width - 1, Math.ceil(maxX) + pad);
  const by1 = Math.min(dimensions.height - 1, Math.ceil(maxY) + pad);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  if (bw <= 0 || bh <= 0) {
    return { dirtyRect: null, modified: false, tileDeltas: [] };
  }

  const regionMask = rasterizeBrushStrokeMask(strokePoints, radius, bx0, by0, bw, bh);

  return runCoreSmartLineFill({
    grid,
    targetLayerId,
    layers,
    dimensions,
    bx0,
    by0,
    bw,
    bh,
    regionMask,
    fillColorHex,
    tolerance,
    referMode,
    preserveExistingTarget: true,
    opaqueUnfilledIsWhite: true,
    targetFormat,
    options,
  });
}
