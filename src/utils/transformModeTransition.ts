import { DirtyRect, Point2D, TransformMode, TransformSession } from '../types/editor';
import { get2DContext } from './canvasUtils';
import { releaseTemporaryCanvas } from './tileEngine';
import {
  computeMeshSubdivisions,
  createDefaultMeshPoints,
  createDefaultPerspectiveQuad,
  evaluateHomography,
  evaluateMeshSurface,
  extractCanvasPixelBuffer,
  getMeshSurfaceBounds,
  getPointsBounds,
  processDeformedTrianglesTransformChunks,
  processMeshWarpTransformChunks,
  processPerspectiveTransformChunks,
  solveUnitSquareToQuad,
  type PixelBuffer,
} from './transformEngine';
import {
  createInitialPuppetState,
  ensurePuppetMesh,
  flipPuppetMesh,
  getDeformedMeshBounds,
  isPuppetDeformed,
  solvePuppetDeformation,
} from './puppetWarpEngine';
import {
  createInitialCageState,
  evaluateCageMesh,
  isCageDeformed,
} from './cageWarpEngine';

const MAX_BAKE_DIM = 8192;
const MAX_BAKE_PIXELS = 64 * 1024 * 1024;
const AFFINE_POS_TOL = 1e-2;
const AFFINE_ORTHO_TOL = 1e-4;
const SNAP_EPS = 1e-4;

function snapNearInt(v: number): number {
  const r = Math.round(v);
  return Math.abs(v - r) < SNAP_EPS ? r : v;
}

/**
 * Generates a (rows x cols) mesh control lattice placed on the exact projective
 * homography of `quad`. Identical to bilinear interpolation when `quad` is affine.
 */
export function createMeshPointsFromPerspectiveQuad(
  quad: [Point2D, Point2D, Point2D, Point2D],
  cols = 4,
  rows = 4
): Point2D[][] {
  const H = solveUnitSquareToQuad(quad[0], quad[1], quad[2], quad[3]);
  if (Math.abs(H.g) < 1e-7 && Math.abs(H.h) < 1e-7) {
    return createDefaultMeshPoints(quad, cols, rows);
  }

  const points: Point2D[][] = [];
  for (let r = 0; r < rows; r++) {
    const v = rows > 1 ? r / (rows - 1) : 0;
    const row: Point2D[] = [];
    for (let c = 0; c < cols; c++) {
      const u = cols > 1 ? c / (cols - 1) : 0;
      row.push(evaluateHomography(H, u, v));
    }
    points.push(row);
  }
  return points;
}

/**
 * Checks whether a perspective quad is strictly convex and has moderate enough
 * projective foreshortening that a Catmull-Rom mesh lattice placed via homography
 * accurately represents it without baking.
 */
export function isPerspectiveQuadSafeForMesh(
  quad: [Point2D, Point2D, Point2D, Point2D]
): boolean {
  for (const p of quad) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
  }

  // Verify strict convexity (supports both CW normal and CCW flipped quads)
  let winding = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-3) return false;
    const s = cross > 0 ? 1 : -1;
    if (winding === 0) winding = s;
    else if (s !== winding) return false;
  }

  const H = solveUnitSquareToQuad(quad[0], quad[1], quad[2], quad[3]);
  const cornerDenoms = [
    1,
    H.g + 1,
    H.g + H.h + 1,
    H.h + 1,
  ];
  let minD = Infinity;
  let maxD = -Infinity;
  for (const d of cornerDenoms) {
    if (!Number.isFinite(d)) return false;
    if (d < minD) minD = d;
    if (d > maxD) maxD = d;
  }
  return minD > 0.35 && maxD < 3.0;
}

export interface DecomposedAffineTransform {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipH: boolean;
  flipV: boolean;
}

/**
 * Attempts to recover an exact affine rectangle (position, size, rotation, H/V flip)
 * from a 4-point quad. Returns null if the quad has perspective distortion, skew, or is degenerate.
 */
export function decomposeQuadToAffine(
  quad: [Point2D, Point2D, Point2D, Point2D],
  preferFlipH = false,
  preferFlipV = false
): DecomposedAffineTransform | null {
  const [p0, p1, p2, p3] = quad;
  for (const p of quad) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  }

  const ux = p1.x - p0.x;
  const uy = p1.y - p0.y;
  const vx = p3.x - p0.x;
  const vy = p3.y - p0.y;

  const width = Math.hypot(ux, uy);
  const height = Math.hypot(vx, vy);
  if (width < 1e-3 || height < 1e-3) return null;

  // Parallelogram check: p2 must equal p1 + (p3 - p0)
  if (
    Math.abs(p2.x - (p1.x + vx)) > AFFINE_POS_TOL ||
    Math.abs(p2.y - (p1.y + vy)) > AFFINE_POS_TOL
  ) {
    return null;
  }

  // Orthogonality check (rejects skew/shear)
  const cosAngle = (ux * vx + uy * vy) / (width * height);
  if (Math.abs(cosAngle) > AFFINE_ORTHO_TOL) {
    return null;
  }

  const cross = ux * vy - uy * vx;
  let flipH: boolean;
  let flipV: boolean;
  if (cross >= 0) {
    if (preferFlipH && preferFlipV) {
      flipH = true;
      flipV = true;
    } else {
      flipH = false;
      flipV = false;
    }
  } else {
    if (preferFlipV && !preferFlipH) {
      flipH = false;
      flipV = true;
    } else if (preferFlipH && !preferFlipV) {
      flipH = true;
      flipV = false;
    } else if (Math.abs(uy) < SNAP_EPS && ux > 0 && vy < 0) {
      flipH = false;
      flipV = true;
    } else {
      flipH = true;
      flipV = false;
    }
  }

  const sx = flipH ? -1 : 1;
  const cos = (ux / width) * sx;
  const sin = (uy / width) * sx;
  let rotation = (Math.atan2(sin, cos) * 180) / Math.PI;
  rotation = ((rotation % 360) + 360) % 360;
  if (Math.abs(rotation - Math.round(rotation)) < SNAP_EPS) {
    rotation = Math.round(rotation) % 360;
  }

  const cx = (p0.x + p2.x) * 0.5;
  const cy = (p0.y + p2.y) * 0.5;
  const finalW = snapNearInt(width);
  const finalH = snapNearInt(height);
  const finalX = snapNearInt(cx - finalW * 0.5);
  const finalY = snapNearInt(cy - finalH * 0.5);

  return {
    x: finalX,
    y: finalY,
    width: finalW,
    height: finalH,
    rotation,
    flipH,
    flipV,
  };
}

/**
 * Attempts to recover an exact affine rectangle from a mesh lattice if all control points
 * remain unmodified on the bilinear grid of a rectangular boundary.
 */
export function decomposeMeshToAffine(
  meshPoints: Point2D[][],
  preferFlipH = false,
  preferFlipV = false
): DecomposedAffineTransform | null {
  const rows = meshPoints.length;
  const cols = meshPoints[0]?.length || 0;
  if (rows < 2 || cols < 2) return null;

  const q0 = meshPoints[0][0];
  const q1 = meshPoints[0][cols - 1];
  const q2 = meshPoints[rows - 1][cols - 1];
  const q3 = meshPoints[rows - 1][0];
  const quad: [Point2D, Point2D, Point2D, Point2D] = [q0, q1, q2, q3];

  const affine = decomposeQuadToAffine(quad, preferFlipH, preferFlipV);
  if (!affine) return null;

  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const ex = (1 - u) * (1 - v) * q0.x + u * (1 - v) * q1.x + u * v * q2.x + (1 - u) * v * q3.x;
      const ey = (1 - u) * (1 - v) * q0.y + u * (1 - v) * q1.y + u * v * q2.y + (1 - u) * v * q3.y;
      const pt = meshPoints[r][c];
      if (Math.abs(pt.x - ex) > AFFINE_POS_TOL || Math.abs(pt.y - ey) > AFFINE_POS_TOL) {
        return null;
      }
    }
  }

  return affine;
}

/**
 * Attempts to recover a 4-point perspective quad from a mesh lattice if all control points
 * match the exact projective homography of its 4 corners.
 */
export function decomposeMeshToPerspectiveQuad(
  meshPoints: Point2D[][]
): [Point2D, Point2D, Point2D, Point2D] | null {
  const rows = meshPoints.length;
  const cols = meshPoints[0]?.length || 0;
  if (rows < 2 || cols < 2) return null;

  const quad: [Point2D, Point2D, Point2D, Point2D] = [
    { ...meshPoints[0][0] },
    { ...meshPoints[0][cols - 1] },
    { ...meshPoints[rows - 1][cols - 1] },
    { ...meshPoints[rows - 1][0] },
  ];
  if (!isPerspectiveQuadSafeForMesh(quad)) return null;

  const H = solveUnitSquareToQuad(quad[0], quad[1], quad[2], quad[3]);
  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const expected = evaluateHomography(H, u, v);
      const pt = meshPoints[r][c];
      if (
        Math.abs(pt.x - expected.x) > AFFINE_POS_TOL ||
        Math.abs(pt.y - expected.y) > AFFINE_POS_TOL
      ) {
        return null;
      }
    }
  }

  return quad;
}

/**
 * CPU straight-alpha triangle rasterizer fallback for Mesh Warp baking when WebGL2 is unavailable.
 */
function rasterizeMeshWarpCpu(
  source: PixelBuffer,
  meshPoints: Point2D[][],
  destRect: DirtyRect,
  subPerCell: number
): Uint8ClampedArray {
  const outW = destRect.width;
  const outH = destRect.height;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const sw = source.width;
  const sh = source.height;
  const rows = meshPoints.length;
  const cols = meshPoints[0]?.length || 0;
  if (sw <= 0 || sh <= 0 || outW <= 0 || outH <= 0 || rows < 2 || cols < 2) return out;

  const totalCols = (cols - 1) * subPerCell;
  const totalRows = (rows - 1) * subPerCell;
  const grid: Point2D[][] = [];
  for (let j = 0; j <= totalRows; j++) {
    const row: Point2D[] = [];
    const v = j / totalRows;
    for (let i = 0; i <= totalCols; i++) {
      const u = i / totalCols;
      row.push(evaluateMeshSurface(meshPoints, u, v));
    }
    grid.push(row);
  }

  const srcData = source.data;
  const ox = destRect.x;
  const oy = destRect.y;

  const sampleBilinearStraight = (sx: number, sy: number, dstOff: number) => {
    const x0 = Math.floor(sx);
    const y0 = Math.floor(sy);
    const fx = sx - x0;
    const fy = sy - y0;
    const x1 = x0 + 1;
    const y1 = y0 + 1;

    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;

    let accR = 0;
    let accG = 0;
    let accB = 0;
    let accA = 0;

    const addTap = (ix: number, iy: number, w: number) => {
      if (ix < 0 || ix >= sw || iy < 0 || iy >= sh) return;
      const off = (iy * sw + ix) << 2;
      const a = srcData[off + 3];
      if (a === 0) return;
      const wa = w * (a * (1 / 255));
      accR += srcData[off] * wa;
      accG += srcData[off + 1] * wa;
      accB += srcData[off + 2] * wa;
      accA += wa;
    };

    addTap(x0, y0, w00);
    addTap(x1, y0, w10);
    addTap(x0, y1, w01);
    addTap(x1, y1, w11);

    if (accA <= 1e-4) return;
    if (accA > 1) accA = 1;
    const invA = 1 / accA;
    out[dstOff] = Math.min(255, Math.max(0, Math.round(accR * invA)));
    out[dstOff + 1] = Math.min(255, Math.max(0, Math.round(accG * invA)));
    out[dstOff + 2] = Math.min(255, Math.max(0, Math.round(accB * invA)));
    out[dstOff + 3] = Math.min(255, Math.max(0, Math.round(accA * 255)));
  };

  const rasterTri = (
    p0: Point2D, u0: number, v0: number,
    p1: Point2D, u1: number, v1: number,
    p2: Point2D, u2: number, v2: number
  ) => {
    const x0 = p0.x - ox;
    const y0 = p0.y - oy;
    const x1 = p1.x - ox;
    const y1 = p1.y - oy;
    const x2 = p2.x - ox;
    const y2 = p2.y - oy;

    const det = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(det) < 1e-6) return;
    const invDet = 1 / det;

    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(outW - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(outH - 1, Math.ceil(Math.max(y0, y1, y2)));

    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      const rowBase = py * outW;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        const w0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) * invDet;
        if (w0 < -1e-4) continue;
        const w1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) * invDet;
        if (w1 < -1e-4) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -1e-4) continue;

        const u = w0 * u0 + w1 * u1 + w2 * u2;
        const v = w0 * v0 + w1 * v1 + w2 * v2;
        sampleBilinearStraight(u * sw - 0.5, v * sh - 0.5, (rowBase + px) << 2);
      }
    }
  };

  for (let j = 0; j < totalRows; j++) {
    const v0 = j / totalRows;
    const v1 = (j + 1) / totalRows;
    const row0 = grid[j];
    const row1 = grid[j + 1];
    for (let i = 0; i < totalCols; i++) {
      const u0 = i / totalCols;
      const u1 = (i + 1) / totalCols;
      const p00 = row0[i];
      const p10 = row0[i + 1];
      const p11 = row1[i + 1];
      const p01 = row1[i];
      rasterTri(p00, u0, v0, p10, u1, v0, p01, u0, v1);
      rasterTri(p10, u1, v0, p11, u1, v1, p01, u0, v1);
    }
  }

  return out;
}

interface TriangleBakeGeometry {
  deformedX: Float32Array;
  deformedY: Float32Array;
  uvX: Float32Array;
  uvY: Float32Array;
  triangles: Uint32Array;
  triOrder?: Uint32Array;
}

function bakeSingleSourceToRect(
  sourceCanvas: HTMLCanvasElement,
  sourcePixels: PixelBuffer | undefined,
  mode: 'perspective' | 'mesh' | 'puppet' | 'cage',
  quad: [Point2D, Point2D, Point2D, Point2D],
  meshPoints: Point2D[][],
  renderBounds: DirtyRect,
  triGeom?: TriangleBakeGeometry
): { data: Uint8ClampedArray; width: number; height: number } | null {
  const resolved = sourcePixels ?? extractCanvasPixelBuffer(sourceCanvas);
  if (!resolved) return null;

  const w = renderBounds.width;
  const h = renderBounds.height;
  const out = new Uint8ClampedArray(w * h * 4);
  const CHUNK = 1024;

  const writeChunk = (
    chunkData: Uint8ClampedArray,
    cx: number,
    cy: number,
    cw: number,
    ch: number
  ) => {
    const relX = cx - renderBounds.x;
    const relY = cy - renderBounds.y;
    for (let row = 0; row < ch; row++) {
      const dstOff = ((relY + row) * w + relX) * 4;
      const srcOff = row * cw * 4;
      out.set(chunkData.subarray(srcOff, srcOff + cw * 4), dstOff);
    }
  };

  if (mode === 'perspective') {
    processPerspectiveTransformChunks(resolved, quad, renderBounds, CHUNK, 32, writeChunk);
    return { data: out, width: w, height: h };
  }

  if ((mode === 'puppet' || mode === 'cage') && triGeom) {
    processDeformedTrianglesTransformChunks(
      resolved,
      triGeom.deformedX,
      triGeom.deformedY,
      triGeom.uvX,
      triGeom.uvY,
      triGeom.triangles,
      renderBounds,
      CHUNK,
      writeChunk,
      triGeom.triOrder
    );
    return { data: out, width: w, height: h };
  }

  const subPerCell = computeMeshSubdivisions(resolved.width, resolved.height, meshPoints, true);
  if (
    processMeshWarpTransformChunks(
      resolved,
      meshPoints,
      renderBounds,
      CHUNK,
      subPerCell,
      writeChunk
    )
  ) {
    return { data: out, width: w, height: h };
  }

  return {
    data: rasterizeMeshWarpCpu(resolved, meshPoints, renderBounds, subPerCell),
    width: w,
    height: h,
  };
}

function findCombinedNonEmptyBounds(
  buffers: Array<{ data: Uint8ClampedArray; width: number; height: number }>,
  fallbackW: number,
  fallbackH: number
): { x: number; y: number; width: number; height: number } {
  let minX = fallbackW;
  let minY = fallbackH;
  let maxX = -1;
  let maxY = -1;

  for (const buf of buffers) {
    const { data, width, height } = buf;
    for (let y = 0; y < height; y++) {
      const rowOff = y * width * 4;
      for (let x = 0; x < width; x++) {
        if (data[rowOff + x * 4 + 3] > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return { x: 0, y: 0, width: Math.max(1, fallbackW), height: Math.max(1, fallbackH) };
  }
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

function cropBuffer(
  buf: { data: Uint8ClampedArray; width: number; height: number },
  relX: number,
  relY: number,
  width: number,
  height: number
): { data: Uint8ClampedArray; width: number; height: number } {
  if (relX === 0 && relY === 0 && width === buf.width && height === buf.height) {
    return buf;
  }
  const out = new Uint8ClampedArray(width * height * 4);
  const rowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    const srcOff = ((relY + y) * buf.width + relX) * 4;
    out.set(buf.data.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
  }
  return { data: out, width, height };
}

function createCanvasFromPixelBuffer(buf: {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = buf.width;
  canvas.height = buf.height;
  const ctx = get2DContext(canvas);
  if (ctx) {
    const img = ctx.createImageData(buf.width, buf.height);
    img.data.set(buf.data);
    ctx.putImageData(img, 0, 0);
  }
  return canvas;
}

/**
 * Bakes the session's current perspective or mesh warp into fresh intermediate source canvas(es)
 * and pixel buffer(s), preserving the original unbaked sources for Reset and retiring superseded
 * intermediate canvases without mutating `session` (React StrictMode safe).
 */
export function bakeTransformSession(
  session: TransformSession,
  targetMode: TransformMode
): TransformSession | null {
  const currentMode = session.mode || 'affine';
  if (
    currentMode !== 'perspective' &&
    currentMode !== 'mesh' &&
    currentMode !== 'puppet' &&
    currentMode !== 'cage'
  ) {
    return null;
  }
  if (typeof document === 'undefined') return null;

  const cols = session.meshCols || 4;
  const rows = session.meshRows || 4;
  const quad =
    session.perspectiveQuad ||
    createDefaultPerspectiveQuad(
      session.x,
      session.y,
      session.width,
      session.height,
      session.rotation,
      session.flipH,
      session.flipV
    );
  const meshPoints = session.meshPoints || createMeshPointsFromPerspectiveQuad(quad, cols, rows);

  let triGeom: TriangleBakeGeometry | undefined;
  let rawBounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };

  if (currentMode === 'perspective') {
    rawBounds = getPointsBounds(quad);
  } else if (currentMode === 'mesh') {
    rawBounds = getMeshSurfaceBounds(meshPoints, 6);
  } else if (currentMode === 'puppet') {
    const previewPixels = session.sourcePixels ?? extractCanvasPixelBuffer(session.sourceCanvas) ?? undefined;
    const sw = previewPixels?.width ?? session.sourceCanvas.width;
    const sh = previewPixels?.height ?? session.sourceCanvas.height;
    const pMesh = ensurePuppetMesh(session.puppet, previewPixels, sw, sh, quad);
    const solved = solvePuppetDeformation(
      pMesh,
      session.puppet?.pins ?? [],
      session.puppet?.rigidity ?? 'normal'
    );
    triGeom = {
      deformedX: solved.x,
      deformedY: solved.y,
      uvX: pMesh.uvX,
      uvY: pMesh.uvY,
      triangles: pMesh.triangles,
      triOrder: solved.triOrder,
    };
    rawBounds = getDeformedMeshBounds(solved.x, solved.y);
  } else {
    const sw = session.sourcePixels?.width ?? session.sourceCanvas.width;
    const sh = session.sourcePixels?.height ?? session.sourceCanvas.height;
    const cageState =
      session.cage ??
      createInitialCageState(
        session.sourcePixels ?? extractCanvasPixelBuffer(session.sourceCanvas) ?? undefined,
        sw,
        sh,
        quad
      );
    const evalRes = evaluateCageMesh(sw, sh, quad, cageState, true);
    triGeom = {
      deformedX: evalRes.deformedX,
      deformedY: evalRes.deformedY,
      uvX: evalRes.uvX,
      uvY: evalRes.uvY,
      triangles: evalRes.triangles,
    };
    rawBounds = getDeformedMeshBounds(evalRes.deformedX, evalRes.deformedY);
  }

  const renderBounds: DirtyRect = {
    x: rawBounds.minX - 1,
    y: rawBounds.minY - 1,
    width: Math.max(1, rawBounds.width + 2),
    height: Math.max(1, rawBounds.height + 2),
  };

  if (
    renderBounds.width > MAX_BAKE_DIM ||
    renderBounds.height > MAX_BAKE_DIM ||
    renderBounds.width * renderBounds.height > MAX_BAKE_PIXELS
  ) {
    return null;
  }

  const bakedPreview = bakeSingleSourceToRect(
    session.sourceCanvas,
    session.sourcePixels,
    currentMode,
    quad,
    meshPoints,
    renderBounds,
    triGeom
  );
  if (!bakedPreview) return null;

  const bakedLayers = new Map<string, { data: Uint8ClampedArray; width: number; height: number }>();
  const allBuffers: Array<{ data: Uint8ClampedArray; width: number; height: number }> = [
    bakedPreview,
  ];

  if (session.layerIds && session.layerIds.length > 0 && session.layerSourceCanvases) {
    for (const lId of session.layerIds) {
      const lCanvas = session.layerSourceCanvases.get(lId);
      if (!lCanvas) continue;
      const lPixels = session.layerSourcePixels?.get(lId);
      const bakedLayer = bakeSingleSourceToRect(
        lCanvas,
        lPixels,
        currentMode,
        quad,
        meshPoints,
        renderBounds,
        triGeom
      );
      if (bakedLayer) {
        bakedLayers.set(lId, bakedLayer);
        allBuffers.push(bakedLayer);
      }
    }
  }

  const tight = findCombinedNonEmptyBounds(allBuffers, renderBounds.width, renderBounds.height);
  const destX = renderBounds.x + tight.x;
  const destY = renderBounds.y + tight.y;
  const destW = tight.width;
  const destH = tight.height;

  const trimmedPreviewPixels = cropBuffer(bakedPreview, tight.x, tight.y, destW, destH);
  const trimmedPreviewCanvas = createCanvasFromPixelBuffer(trimmedPreviewPixels);

  let nextLayerCanvases = session.layerSourceCanvases;
  let nextLayerPixels = session.layerSourcePixels;
  if (bakedLayers.size > 0) {
    nextLayerCanvases = new Map<string, HTMLCanvasElement>();
    nextLayerPixels = new Map<string, { data: Uint8ClampedArray; width: number; height: number }>();
    for (const [lId, buf] of bakedLayers.entries()) {
      const trimmed = cropBuffer(buf, tight.x, tight.y, destW, destH);
      nextLayerPixels.set(lId, trimmed);
      nextLayerCanvases.set(lId, createCanvasFromPixelBuffer(trimmed));
    }
  }

  const originalSourceCanvas = session.originalSourceCanvas ?? session.sourceCanvas;
  const originalSourcePixels = session.originalSourcePixels ?? session.sourcePixels;
  const originalLayerSourceCanvases =
    session.originalLayerSourceCanvases ?? session.layerSourceCanvases;
  const originalLayerSourcePixels =
    session.originalLayerSourcePixels ?? session.layerSourcePixels;

  const retiredCanvases = [...(session.retiredCanvases ?? [])];
  if (session.sourceCanvas !== originalSourceCanvas) {
    retiredCanvases.push(session.sourceCanvas);
  }
  if (
    session.layerSourceCanvases &&
    originalLayerSourceCanvases &&
    session.layerSourceCanvases !== originalLayerSourceCanvases
  ) {
    for (const c of session.layerSourceCanvases.values()) {
      retiredCanvases.push(c);
    }
  }

  const nextQuad = createDefaultPerspectiveQuad(destX, destY, destW, destH, 0, false, false);
  const nextMesh = createDefaultMeshPoints(nextQuad, cols, rows);

  const nextPuppet =
    targetMode === 'puppet'
      ? createInitialPuppetState(trimmedPreviewPixels, destW, destH, nextQuad, {
          density: session.puppet?.density,
          expansion: session.puppet?.expansion,
          rigidity: session.puppet?.rigidity,
          showMesh: session.puppet?.showMesh,
        })
      : undefined;

  const nextCage =
    targetMode === 'cage'
      ? createInitialCageState(trimmedPreviewPixels, destW, destH, nextQuad)
      : undefined;

  return {
    ...session,
    mode: targetMode,
    sourceCanvas: trimmedPreviewCanvas,
    sourcePixels: trimmedPreviewPixels,
    originalSourceCanvas,
    originalSourcePixels,
    layerSourceCanvases: nextLayerCanvases,
    layerSourcePixels: nextLayerPixels,
    originalLayerSourceCanvases,
    originalLayerSourcePixels,
    retiredCanvases,
    x: destX,
    y: destY,
    width: destW,
    height: destH,
    rotation: 0,
    flipH: false,
    flipV: false,
    perspectiveQuad: nextQuad,
    meshCols: cols,
    meshRows: rows,
    meshPoints: nextMesh,
    puppet: nextPuppet,
    cage: nextCage,
  };
}

function buildLosslessTargetSession(
  session: TransformSession,
  targetMode: TransformMode,
  quad: [Point2D, Point2D, Point2D, Point2D],
  affineOverride?: DecomposedAffineTransform
): TransformSession {
  const cols = session.meshCols || 4;
  const rows = session.meshRows || 4;
  const base: TransformSession = affineOverride
    ? {
        ...session,
        x: affineOverride.x,
        y: affineOverride.y,
        width: affineOverride.width,
        height: affineOverride.height,
        rotation: affineOverride.rotation,
        flipH: affineOverride.flipH,
        flipV: affineOverride.flipV,
      }
    : { ...session };

  if (targetMode === 'affine') {
    return {
      ...base,
      mode: 'affine',
      perspectiveQuad: quad,
      meshCols: cols,
      meshRows: rows,
      meshPoints: createDefaultMeshPoints(quad, cols, rows),
      puppet: undefined,
      cage: undefined,
    };
  }

  if (targetMode === 'perspective') {
    return {
      ...base,
      mode: 'perspective',
      perspectiveQuad: quad,
      meshCols: cols,
      meshRows: rows,
      meshPoints: createMeshPointsFromPerspectiveQuad(quad, cols, rows),
      puppet: undefined,
      cage: undefined,
    };
  }

  if (targetMode === 'mesh') {
    return {
      ...base,
      mode: 'mesh',
      perspectiveQuad: quad,
      meshCols: cols,
      meshRows: rows,
      meshPoints: createMeshPointsFromPerspectiveQuad(quad, cols, rows),
      puppet: undefined,
      cage: undefined,
    };
  }

  const srcPixels = base.sourcePixels ?? extractCanvasPixelBuffer(base.sourceCanvas) ?? undefined;
  const sw = srcPixels?.width ?? base.sourceCanvas.width;
  const sh = srcPixels?.height ?? base.sourceCanvas.height;

  if (targetMode === 'puppet') {
    return {
      ...base,
      mode: 'puppet',
      perspectiveQuad: quad,
      meshCols: cols,
      meshRows: rows,
      meshPoints: createDefaultMeshPoints(quad, cols, rows),
      puppet: createInitialPuppetState(srcPixels, sw, sh, quad, {
        density: session.puppet?.density,
        expansion: session.puppet?.expansion,
        rigidity: session.puppet?.rigidity,
        showMesh: session.puppet?.showMesh,
      }),
      cage: undefined,
    };
  }

  // targetMode === 'cage'
  return {
    ...base,
    mode: 'cage',
    perspectiveQuad: quad,
    meshCols: cols,
    meshRows: rows,
    meshPoints: createDefaultMeshPoints(quad, cols, rows),
    puppet: undefined,
    cage: createInitialCageState(srcPixels, sw, sh, quad),
  };
}

/**
 * Transitions an active TransformSession from its current mode to `newMode`,
 * preserving all edits made so far (move, scale, rotate, flip, perspective, mesh, puppet, cage)
 * so the user can continue seamlessly in the new transformation mode.
 */
export function switchTransformSessionMode(
  session: TransformSession,
  newMode: TransformMode
): TransformSession {
  const currentMode: TransformMode = session.mode || 'affine';
  if (newMode === currentMode) return session;

  const cols = session.meshCols || 4;
  const rows = session.meshRows || 4;

  // 1. Leaving Affine (Free Transform) -> exact lossless geometric transfer
  if (currentMode === 'affine') {
    const quad = createDefaultPerspectiveQuad(
      session.x,
      session.y,
      session.width,
      session.height,
      session.rotation,
      session.flipH,
      session.flipV
    );
    return buildLosslessTargetSession(session, newMode, quad);
  }

  // 2. Leaving Perspective
  if (currentMode === 'perspective') {
    const quad =
      session.perspectiveQuad ||
      createDefaultPerspectiveQuad(
        session.x,
        session.y,
        session.width,
        session.height,
        session.rotation,
        session.flipH,
        session.flipV
      );

    if (newMode === 'mesh') {
      if (isPerspectiveQuadSafeForMesh(quad)) {
        return {
          ...session,
          mode: 'mesh',
          perspectiveQuad: quad,
          meshCols: cols,
          meshRows: rows,
          meshPoints: createMeshPointsFromPerspectiveQuad(quad, cols, rows),
          puppet: undefined,
          cage: undefined,
        };
      }
      return bakeTransformSession(session, 'mesh') ?? {
        ...session,
        mode: 'mesh',
        perspectiveQuad: quad,
        meshCols: cols,
        meshRows: rows,
        meshPoints: createDefaultMeshPoints(quad, cols, rows),
      };
    }

    // perspective -> affine | puppet | cage
    const decomposed = decomposeQuadToAffine(quad, session.flipH, session.flipV);
    if (decomposed) {
      return buildLosslessTargetSession(session, newMode, quad, decomposed);
    }

    const baked = bakeTransformSession(session, newMode);
    if (baked) return baked;

    const b = getPointsBounds(quad);
    const fallbackQuad = createDefaultPerspectiveQuad(b.minX, b.minY, b.width, b.height, 0);
    return buildLosslessTargetSession(session, newMode, fallbackQuad, {
      x: b.minX,
      y: b.minY,
      width: b.width,
      height: b.height,
      rotation: 0,
      flipH: false,
      flipV: false,
    });
  }

  // 3. Leaving Puppet Warp
  if (currentMode === 'puppet') {
    const quad =
      session.perspectiveQuad ||
      createDefaultPerspectiveQuad(
        session.x,
        session.y,
        session.width,
        session.height,
        session.rotation,
        session.flipH,
        session.flipV
      );

    if (!isPuppetDeformed(session.puppet)) {
      const decomposed = decomposeQuadToAffine(quad, session.flipH, session.flipV);
      return buildLosslessTargetSession(session, newMode, quad, decomposed ?? undefined);
    }

    const baked = bakeTransformSession(session, newMode);
    if (baked) return baked;
    return buildLosslessTargetSession(session, newMode, quad);
  }

  // 4. Leaving Cage Transform
  if (currentMode === 'cage') {
    const quad =
      session.perspectiveQuad ||
      createDefaultPerspectiveQuad(
        session.x,
        session.y,
        session.width,
        session.height,
        session.rotation,
        session.flipH,
        session.flipV
      );

    if (!isCageDeformed(session.cage)) {
      const decomposed = decomposeQuadToAffine(quad, session.flipH, session.flipV);
      return buildLosslessTargetSession(session, newMode, quad, decomposed ?? undefined);
    }

    const baked = bakeTransformSession(session, newMode);
    if (baked) return baked;
    return buildLosslessTargetSession(session, newMode, quad);
  }

  // 5. Leaving Mesh
  const fallbackQuad =
    session.perspectiveQuad ||
    createDefaultPerspectiveQuad(
      session.x,
      session.y,
      session.width,
      session.height,
      session.rotation,
      session.flipH,
      session.flipV
    );
  const meshPoints =
    session.meshPoints || createMeshPointsFromPerspectiveQuad(fallbackQuad, cols, rows);

  if (newMode === 'affine' || newMode === 'puppet' || newMode === 'cage') {
    const decomposed = decomposeMeshToAffine(meshPoints, session.flipH, session.flipV);
    if (decomposed) {
      const quad = createDefaultPerspectiveQuad(
        decomposed.x,
        decomposed.y,
        decomposed.width,
        decomposed.height,
        decomposed.rotation,
        decomposed.flipH,
        decomposed.flipV
      );
      return buildLosslessTargetSession(session, newMode, quad, decomposed);
    }

    const baked = bakeTransformSession(session, newMode);
    if (baked) return baked;

    const b = getMeshSurfaceBounds(meshPoints, 6);
    const bQuad = createDefaultPerspectiveQuad(b.minX, b.minY, b.width, b.height, 0);
    return buildLosslessTargetSession(session, newMode, bQuad, {
      x: b.minX,
      y: b.minY,
      width: b.width,
      height: b.height,
      rotation: 0,
      flipH: false,
      flipV: false,
    });
  }

  // mesh -> perspective
  const decomposedQuad = decomposeMeshToPerspectiveQuad(meshPoints);
  if (decomposedQuad) {
    return {
      ...session,
      mode: 'perspective',
      perspectiveQuad: decomposedQuad,
      meshPoints,
      puppet: undefined,
      cage: undefined,
    };
  }

  const baked = bakeTransformSession(session, 'perspective');
  if (baked) return baked;

  const b = getMeshSurfaceBounds(meshPoints, 6);
  return {
    ...session,
    mode: 'perspective',
    perspectiveQuad: createDefaultPerspectiveQuad(b.minX, b.minY, b.width, b.height, 0),
    puppet: undefined,
    cage: undefined,
  };
}

/**
 * Flips an active TransformSession horizontally or vertically in any mode
 * (affine, perspective, mesh, puppet, or cage).
 */
export function flipTransformSession(
  session: TransformSession,
  axis: 'horizontal' | 'vertical'
): TransformSession {
  const mode: TransformMode = session.mode || 'affine';
  const nextFlipH = axis === 'horizontal' ? !session.flipH : session.flipH;
  const nextFlipV = axis === 'vertical' ? !session.flipV : session.flipV;

  if (mode === 'affine') {
    return {
      ...session,
      flipH: nextFlipH,
      flipV: nextFlipV,
    };
  }

  const quad =
    session.perspectiveQuad ||
    createDefaultPerspectiveQuad(
      session.x,
      session.y,
      session.width,
      session.height,
      session.rotation,
      session.flipH,
      session.flipV
    );

  if (mode === 'perspective') {
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const p of quad) {
      const v = axis === 'horizontal' ? p.x : p.y;
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
    const mid = (minVal + maxVal) * 0.5;
    const flippedQuad = quad.map((p) =>
      axis === 'horizontal'
        ? { x: 2 * mid - p.x, y: p.y }
        : { x: p.x, y: 2 * mid - p.y }
    ) as [Point2D, Point2D, Point2D, Point2D];

    return {
      ...session,
      flipH: nextFlipH,
      flipV: nextFlipV,
      perspectiveQuad: flippedQuad,
    };
  }

  if (mode === 'puppet') {
    const srcPixels = session.sourcePixels ?? extractCanvasPixelBuffer(session.sourceCanvas) ?? undefined;
    const sw = srcPixels?.width ?? session.sourceCanvas.width;
    const sh = srcPixels?.height ?? session.sourceCanvas.height;
    const pMesh = ensurePuppetMesh(session.puppet, srcPixels, sw, sh, quad);
    const solved = solvePuppetDeformation(
      pMesh,
      session.puppet?.pins ?? [],
      session.puppet?.rigidity ?? 'normal'
    );
    const bounds = getDeformedMeshBounds(solved.x, solved.y);
    const mid =
      axis === 'horizontal'
        ? (bounds.minX + bounds.maxX) * 0.5
        : (bounds.minY + bounds.maxY) * 0.5;

    const flippedQuad = quad.map((p) =>
      axis === 'horizontal'
        ? { x: 2 * mid - p.x, y: p.y }
        : { x: p.x, y: 2 * mid - p.y }
    ) as [Point2D, Point2D, Point2D, Point2D];

    const flippedMesh = flipPuppetMesh(pMesh, axis, mid);
    const flippedPins = (session.puppet?.pins ?? []).map((pin) => ({
      ...pin,
      restX: axis === 'horizontal' ? 2 * mid - pin.restX : pin.restX,
      restY: axis === 'vertical' ? 2 * mid - pin.restY : pin.restY,
      x: axis === 'horizontal' ? 2 * mid - pin.x : pin.x,
      y: axis === 'vertical' ? 2 * mid - pin.y : pin.y,
      rotation: -pin.rotation,
    }));

    return {
      ...session,
      flipH: nextFlipH,
      flipV: nextFlipV,
      perspectiveQuad: flippedQuad,
      puppet: {
        rigidity: session.puppet?.rigidity ?? 'normal',
        density: session.puppet?.density ?? 'normal',
        expansion: session.puppet?.expansion ?? 6,
        showMesh: session.puppet?.showMesh ?? true,
        selectedPinId: session.puppet?.selectedPinId ?? null,
        pins: flippedPins,
        mesh: flippedMesh,
      },
    };
  }

  if (mode === 'cage') {
    const cage = session.cage;
    const ptsForMid = cage && cage.points.length > 0 ? cage.points : quad;
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const p of ptsForMid) {
      const v = axis === 'horizontal' ? p.x : p.y;
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
    const mid = (minVal + maxVal) * 0.5;
    const flippedQuad = quad.map((p) =>
      axis === 'horizontal'
        ? { x: 2 * mid - p.x, y: p.y }
        : { x: p.x, y: 2 * mid - p.y }
    ) as [Point2D, Point2D, Point2D, Point2D];

    const flippedCage = cage
      ? {
          ...cage,
          points: cage.points.map((pt) => ({
            ...pt,
            restX: axis === 'horizontal' ? 2 * mid - pt.restX : pt.restX,
            restY: axis === 'vertical' ? 2 * mid - pt.restY : pt.restY,
            x: axis === 'horizontal' ? 2 * mid - pt.x : pt.x,
            y: axis === 'vertical' ? 2 * mid - pt.y : pt.y,
          })),
        }
      : undefined;

    return {
      ...session,
      flipH: nextFlipH,
      flipV: nextFlipV,
      perspectiveQuad: flippedQuad,
      cage: flippedCage,
    };
  }

  // mesh mode
  const cols = session.meshCols || 4;
  const rows = session.meshRows || 4;
  const meshPoints = session.meshPoints || createDefaultMeshPoints(quad, cols, rows);
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const row of meshPoints) {
    for (const p of row) {
      const v = axis === 'horizontal' ? p.x : p.y;
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
  }
  const mid = (minVal + maxVal) * 0.5;
  const flippedMesh = meshPoints.map((row) =>
    row.map((p) =>
      axis === 'horizontal'
        ? { x: 2 * mid - p.x, y: p.y }
        : { x: p.x, y: 2 * mid - p.y }
    )
  );

  return {
    ...session,
    flipH: nextFlipH,
    flipV: nextFlipV,
    meshPoints: flippedMesh,
  };
}

/**
 * Resets a TransformSession completely back to its initial unbaked pixels and original bounds.
 */
export function resetTransformSession(session: TransformSession): TransformSession {
  const cols = session.meshCols || 4;
  const rows = session.meshRows || 4;
  const defQuad = createDefaultPerspectiveQuad(
    session.bounds.x,
    session.bounds.y,
    session.bounds.width,
    session.bounds.height,
    0,
    false,
    false
  );

  const restoredSourceCanvas = session.originalSourceCanvas ?? session.sourceCanvas;
  const restoredSourcePixels = session.originalSourceCanvas
    ? session.originalSourcePixels
    : session.sourcePixels;
  const restoredLayerCanvases =
    session.originalLayerSourceCanvases ?? session.layerSourceCanvases;
  const restoredLayerPixels = session.originalLayerSourceCanvases
    ? session.originalLayerSourcePixels
    : session.layerSourcePixels;

  const retiredCanvases = [...(session.retiredCanvases ?? [])];
  if (session.sourceCanvas !== restoredSourceCanvas) {
    retiredCanvases.push(session.sourceCanvas);
  }
  if (
    session.layerSourceCanvases &&
    restoredLayerCanvases &&
    session.layerSourceCanvases !== restoredLayerCanvases
  ) {
    for (const c of session.layerSourceCanvases.values()) {
      retiredCanvases.push(c);
    }
  }

  const resolvedPixels =
    restoredSourcePixels ?? extractCanvasPixelBuffer(restoredSourceCanvas) ?? undefined;
  const sw = resolvedPixels?.width ?? restoredSourceCanvas.width;
  const sh = resolvedPixels?.height ?? restoredSourceCanvas.height;

  const nextPuppet =
    session.mode === 'puppet'
      ? createInitialPuppetState(resolvedPixels, sw, sh, defQuad, {
          density: session.puppet?.density,
          expansion: session.puppet?.expansion,
          rigidity: session.puppet?.rigidity,
          showMesh: session.puppet?.showMesh,
        })
      : undefined;

  const nextCage =
    session.mode === 'cage'
      ? createInitialCageState(resolvedPixels, sw, sh, defQuad)
      : undefined;

  return {
    ...session,
    sourceCanvas: restoredSourceCanvas,
    sourcePixels: restoredSourcePixels,
    originalSourceCanvas: undefined,
    originalSourcePixels: undefined,
    layerSourceCanvases: restoredLayerCanvases,
    layerSourcePixels: restoredLayerPixels,
    originalLayerSourceCanvases: undefined,
    originalLayerSourcePixels: undefined,
    retiredCanvases,
    x: session.bounds.x,
    y: session.bounds.y,
    width: session.bounds.width,
    height: session.bounds.height,
    rotation: 0,
    flipH: false,
    flipV: false,
    perspectiveQuad: defQuad,
    meshCols: cols,
    meshRows: rows,
    meshPoints: createDefaultMeshPoints(defQuad, cols, rows),
    puppet: nextPuppet,
    cage: nextCage,
  };
}

/**
 * Safely releases all temporary canvases owned by a TransformSession
 * (active, original unbaked, per-layer, and retired intermediate canvases).
 */
export function releaseTransformSessionCanvases(session: TransformSession): void {
  const unique = new Set<HTMLCanvasElement>();
  if (session.sourceCanvas) unique.add(session.sourceCanvas);
  if (session.originalSourceCanvas) unique.add(session.originalSourceCanvas);
  if (session.layerSourceCanvases) {
    for (const c of session.layerSourceCanvases.values()) unique.add(c);
  }
  if (session.originalLayerSourceCanvases) {
    for (const c of session.originalLayerSourceCanvases.values()) unique.add(c);
  }
  if (session.retiredCanvases) {
    for (const c of session.retiredCanvases) unique.add(c);
  }
  for (const canvas of unique) {
    releaseTemporaryCanvas(canvas);
  }
}
