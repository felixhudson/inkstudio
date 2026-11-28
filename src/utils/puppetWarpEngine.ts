import {
  Point2D,
  PuppetMeshData,
  PuppetMeshDensity,
  PuppetPin,
  PuppetRigidityMode,
  PuppetWarpState,
} from '../types/editor';
import type { PixelBuffer } from './transformResampler';

export interface PuppetDeformedResult {
  x: Float32Array;
  y: Float32Array;
  triOrder?: Uint32Array;
}

export interface PuppetMeshBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

const SQRT3_OVER_2 = Math.sqrt(3) * 0.5;
const PIN_POS_WEIGHT = 1000.0;
const PIN_ROT_WEIGHT = 450.0;
const TIKHONOV_EPS = 1e-6;

/**
 * Computes barycentric coordinates (b0, b1, b2) of point (px, py) with respect to
 * triangle (ax, ay) - (bx, by) - (cx, cy). Returns null for degenerate triangles.
 */
export function computeBarycentric(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): [number, number, number] | null {
  const v0x = bx - ax;
  const v0y = by - ay;
  const v1x = cx - ax;
  const v1y = cy - ay;
  const det = v0x * v1y - v1x * v0y;
  if (Math.abs(det) < 1e-8) return null;
  const invDet = 1 / det;
  const v2x = px - ax;
  const v2y = py - ay;
  const b1 = (v2x * v1y - v1x * v2y) * invDet;
  const b2 = (v0x * v2y - v2x * v0y) * invDet;
  const b0 = 1 - b1 - b2;
  return [b0, b1, b2];
}

/**
 * Closest point on a triangle to (px, py), returning clamped barycentric coordinates
 * and squared distance.
 */
function closestPointOnTriangleBary(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): { b0: number; b1: number; b2: number; distSq: number } {
  const bary = computeBarycentric(px, py, ax, ay, bx, by, cx, cy);
  if (bary && bary[0] >= -1e-6 && bary[1] >= -1e-6 && bary[2] >= -1e-6) {
    const b0 = Math.max(0, bary[0]);
    const b1 = Math.max(0, bary[1]);
    const b2 = Math.max(0, bary[2]);
    const s = b0 + b1 + b2 || 1;
    return { b0: b0 / s, b1: b1 / s, b2: b2 / s, distSq: 0 };
  }

  // Project onto each of the 3 edges and take the closest
  const projEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-10 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / lenSq)) : 0;
    const qx = x0 + t * dx;
    const qy = y0 + t * dy;
    return { t, distSq: (px - qx) * (px - qx) + (py - qy) * (py - qy) };
  };

  const e01 = projEdge(ax, ay, bx, by);
  const e12 = projEdge(bx, by, cx, cy);
  const e20 = projEdge(cx, cy, ax, ay);

  if (e01.distSq <= e12.distSq && e01.distSq <= e20.distSq) {
    return { b0: 1 - e01.t, b1: e01.t, b2: 0, distSq: e01.distSq };
  }
  if (e12.distSq <= e20.distSq) {
    return { b0: 0, b1: 1 - e12.t, b2: e12.t, distSq: e12.distSq };
  }
  return { b0: e20.t, b1: 0, b2: 1 - e20.t, distSq: e20.distSq };
}

/**
 * Evaluates bilinear mapping of unit square (u, v) onto quad [TL, TR, BR, BL].
 */
function evalBilinearQuad(
  quad: [Point2D, Point2D, Point2D, Point2D],
  u: number,
  v: number
): Point2D {
  const [q0, q1, q2, q3] = quad;
  const w00 = (1 - u) * (1 - v);
  const w10 = u * (1 - v);
  const w11 = u * v;
  const w01 = (1 - u) * v;
  return {
    x: w00 * q0.x + w10 * q1.x + w11 * q2.x + w01 * q3.x,
    y: w00 * q0.y + w10 * q1.y + w11 * q2.y + w01 * q3.y,
  };
}

/**
 * Builds an equilateral-lattice silhouette-conforming triangle mesh over the opaque
 * regions of `sourcePixels` (with `expansion` px padding so thin lines & AA halos
 * are never clipped and narrow lineart gaps bridge cleanly).
 */
export function buildPuppetMesh(
  sourcePixels: PixelBuffer | undefined,
  sourceWidth: number,
  sourceHeight: number,
  quad: [Point2D, Point2D, Point2D, Point2D],
  density: PuppetMeshDensity = 'normal',
  expansion = 6
): PuppetMeshData {
  const sw = Math.max(1, sourceWidth);
  const sh = Math.max(1, sourceHeight);
  const safeExpansion = Math.max(0, Math.min(48, expansion));

  // Build an integral image (summed-area table) over a fast occupancy grid so we can
  // test whether any triangle's expanded bbox touches any opaque pixel in O(1).
  const occScale = Math.max(1, Math.floor(Math.max(sw, sh) / 512));
  const occW = Math.max(1, Math.ceil(sw / occScale));
  const occH = Math.max(1, Math.ceil(sh / occScale));
  const integral = new Int32Array((occW + 1) * (occH + 1));

  let opaqueCells = 0;
  const hasPixels = Boolean(sourcePixels && sourcePixels.data.length >= sw * sh * 4);
  if (hasPixels && sourcePixels) {
    const data = sourcePixels.data;
    const occ = new Uint8Array(occW * occH);
    for (let y = 0; y < sh; y++) {
      const oy = (y / occScale) | 0;
      const rowOff = y * sw * 4;
      const occRow = oy * occW;
      for (let x = 0; x < sw; x++) {
        if (data[rowOff + (x << 2) + 3] > 2) {
          occ[occRow + ((x / occScale) | 0)] = 1;
        }
      }
    }
    for (let oy = 0; oy < occH; oy++) {
      let rowSum = 0;
      const prevRow = oy * (occW + 1);
      const currRow = (oy + 1) * (occW + 1);
      const occRow = oy * occW;
      for (let ox = 0; ox < occW; ox++) {
        const v = occ[occRow + ox];
        if (v) opaqueCells++;
        rowSum += v;
        integral[currRow + ox + 1] = integral[prevRow + ox + 1] + rowSum;
      }
    }
  } else {
    opaqueCells = occW * occH;
    for (let oy = 0; oy < occH; oy++) {
      const prevRow = oy * (occW + 1);
      const currRow = (oy + 1) * (occW + 1);
      for (let ox = 0; ox < occW; ox++) {
        integral[currRow + ox + 1] = integral[prevRow + ox + 1] + (ox + 1);
      }
    }
  }

  const hasAnyOpaque = opaqueCells > 0;
  const queryHasOpaque = (minX: number, minY: number, maxX: number, maxY: number): boolean => {
    if (!hasAnyOpaque) return true;
    const gx0 = Math.max(0, Math.floor((minX - safeExpansion) / occScale));
    const gy0 = Math.max(0, Math.floor((minY - safeExpansion) / occScale));
    const gx1 = Math.min(occW, Math.ceil((maxX + safeExpansion) / occScale));
    const gy1 = Math.min(occH, Math.ceil((maxY + safeExpansion) / occScale));
    if (gx1 <= gx0 || gy1 <= gy0) return false;
    const stride = occW + 1;
    const sum =
      integral[gy1 * stride + gx1] -
      integral[gy0 * stride + gx1] -
      integral[gy1 * stride + gx0] +
      integral[gy0 * stride + gx0];
    return sum > 0;
  };

  // Estimate effective padded opaque area to adapt equilateral triangle edge step
  const cellAreaPx = occScale * occScale;
  const rawOpaqueArea = hasAnyOpaque ? opaqueCells * cellAreaPx : sw * sh;
  const perimeterEst = 4 * Math.sqrt(Math.max(1, rawOpaqueArea));
  const paddedArea = Math.min(
    (sw + safeExpansion * 2) * (sh + safeExpansion * 2),
    Math.max(1, rawOpaqueArea + perimeterEst * (safeExpansion + 4))
  );

  const targetVerts = density === 'coarse' ? 170 : density === 'fine' ? 680 : 360;
  const idealStep = Math.sqrt(paddedArea / (SQRT3_OVER_2 * targetVerts));
  const minDim = Math.min(sw, sh);
  const maxDim = Math.max(sw, sh);
  const minStep = Math.max(4, maxDim / 54);
  const maxStep = Math.max(8, Math.min(maxDim / 4, Math.max(minDim / 2, maxDim / 10)));
  const step = Math.max(minStep, Math.min(maxStep, idealStep));
  const rowStep = step * SQRT3_OVER_2;

  // Pad lattice slightly past [0, sw] x [0, sh] so border pixels & expansion fit cleanly
  const margin = Math.min(step * 0.75, safeExpansion + 2);
  const startX = -margin - step * 0.5;
  const startY = -margin;
  const endX = sw + margin + step * 0.5;
  const endY = sh + margin;

  const gridCols = Math.max(2, Math.ceil((endX - startX) / step) + 1);
  const gridRows = Math.max(2, Math.ceil((endY - startY) / rowStep) + 1);

  const latticeX = (r: number, c: number) => startX + c * step + ((r & 1) ? step * 0.5 : 0);
  const latticeY = (r: number) => startY + r * rowStep;

  // Candidate equilateral triangles from staggered hex lattice
  const rawTris: number[] = [];
  const usedLattice = new Uint8Array(gridRows * gridCols);

  const tryAddTri = (r0: number, c0: number, r1: number, c1: number, r2: number, c2: number) => {
    const x0 = latticeX(r0, c0);
    const y0 = latticeY(r0);
    const x1 = latticeX(r1, c1);
    const y1 = latticeY(r1);
    const x2 = latticeX(r2, c2);
    const y2 = latticeY(r2);

    const tMinX = Math.min(x0, x1, x2);
    const tMaxX = Math.max(x0, x1, x2);
    const tMinY = Math.min(y0, y1, y2);
    const tMaxY = Math.max(y0, y1, y2);

    if (tMaxX < 0 || tMinX > sw || tMaxY < 0 || tMinY > sh) return;
    if (!queryHasOpaque(tMinX, tMinY, tMaxX, tMaxY)) return;

    const i0 = r0 * gridCols + c0;
    const i1 = r1 * gridCols + c1;
    const i2 = r2 * gridCols + c2;
    usedLattice[i0] = 1;
    usedLattice[i1] = 1;
    usedLattice[i2] = 1;
    rawTris.push(i0, i1, i2);
  };

  for (let r = 0; r < gridRows - 1; r++) {
    const isOdd = (r & 1) === 1;
    for (let c = 0; c < gridCols - 1; c++) {
      if (!isOdd) {
        // Even row r -> odd row r+1 (shifted +0.5 step)
        // Triangle A: (r, c), (r, c+1), (r+1, c)
        tryAddTri(r, c, r, c + 1, r + 1, c);
        // Triangle B: (r, c+1), (r+1, c+1), (r+1, c)
        tryAddTri(r, c + 1, r + 1, c + 1, r + 1, c);
      } else {
        // Odd row r (shifted +0.5 step) -> even row r+1
        // Triangle A: (r, c), (r+1, c+1), (r+1, c)
        tryAddTri(r, c, r + 1, c + 1, r + 1, c);
        // Triangle B: (r, c), (r, c+1), (r+1, c+1)
        tryAddTri(r, c, r, c + 1, r + 1, c + 1);
      }
    }
  }

  // Fallback if somehow no triangles were selected (e.g., 1x1 fully transparent)
  if (rawTris.length === 0) {
    const fallbackQuad: [Point2D, Point2D, Point2D, Point2D] = [
      evalBilinearQuad(quad, 0, 0),
      evalBilinearQuad(quad, 1, 0),
      evalBilinearQuad(quad, 1, 1),
      evalBilinearQuad(quad, 0, 1),
    ];
    return {
      sourceWidth: sw,
      sourceHeight: sh,
      restLocalX: new Float32Array([0, sw, sw, 0]),
      restLocalY: new Float32Array([0, 0, sh, sh]),
      restWorldX: new Float32Array(fallbackQuad.map((p) => p.x)),
      restWorldY: new Float32Array(fallbackQuad.map((p) => p.y)),
      uvX: new Float32Array([0, 1, 1, 0]),
      uvY: new Float32Array([0, 0, 1, 1]),
      triangles: new Uint32Array([0, 1, 2, 0, 2, 3]),
      edges: new Uint32Array([0, 1, 1, 2, 2, 3, 3, 0, 0, 2]),
      componentId: new Int32Array([0, 0, 0, 0]),
      componentCount: 1,
      density,
      expansion: safeExpansion,
    };
  }

  // Assign compact vertex indices along the SHORTER axis to minimize Skyline Cholesky bandwidth
  const latticeToCompact = new Int32Array(gridRows * gridCols).fill(-1);
  const sweepColsFirst = gridCols > gridRows;
  let vertCount = 0;

  if (sweepColsFirst) {
    for (let c = 0; c < gridCols; c++) {
      for (let r = 0; r < gridRows; r++) {
        const idx = r * gridCols + c;
        if (usedLattice[idx]) {
          latticeToCompact[idx] = vertCount++;
        }
      }
    }
  } else {
    for (let r = 0; r < gridRows; r++) {
      for (let c = 0; c < gridCols; c++) {
        const idx = r * gridCols + c;
        if (usedLattice[idx]) {
          latticeToCompact[idx] = vertCount++;
        }
      }
    }
  }

  const restLocalX = new Float32Array(vertCount);
  const restLocalY = new Float32Array(vertCount);
  const restWorldX = new Float32Array(vertCount);
  const restWorldY = new Float32Array(vertCount);
  const uvX = new Float32Array(vertCount);
  const uvY = new Float32Array(vertCount);

  for (let r = 0; r < gridRows; r++) {
    const ly = latticeY(r);
    const v = ly / sh;
    for (let c = 0; c < gridCols; c++) {
      const compact = latticeToCompact[r * gridCols + c];
      if (compact < 0) continue;
      const lx = latticeX(r, c);
      const u = lx / sw;
      const world = evalBilinearQuad(quad, u, v);
      restLocalX[compact] = lx;
      restLocalY[compact] = ly;
      restWorldX[compact] = world.x;
      restWorldY[compact] = world.y;
      uvX[compact] = u;
      uvY[compact] = v;
    }
  }

  const triangles = new Uint32Array(rawTris.length);
  for (let i = 0; i < rawTris.length; i++) {
    triangles[i] = latticeToCompact[rawTris[i]];
  }

  // Collect unique edges and compute connected components via BFS
  const adj: number[][] = Array.from({ length: vertCount }, () => []);
  const edgeSet = new Set<number>();
  const edgeList: number[] = [];

  const registerEdge = (a: number, b: number) => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = lo * vertCount + hi;
    if (!edgeSet.has(key)) {
      edgeSet.add(key);
      edgeList.push(lo, hi);
      adj[lo].push(hi);
      adj[hi].push(lo);
    }
  };

  for (let t = 0; t < triangles.length; t += 3) {
    const i0 = triangles[t];
    const i1 = triangles[t + 1];
    const i2 = triangles[t + 2];
    registerEdge(i0, i1);
    registerEdge(i1, i2);
    registerEdge(i2, i0);
  }

  const componentId = new Int32Array(vertCount).fill(-1);
  let componentCount = 0;
  const queue = new Int32Array(vertCount);
  for (let start = 0; start < vertCount; start++) {
    if (componentId[start] >= 0) continue;
    const cid = componentCount++;
    componentId[start] = cid;
    let qHead = 0;
    let qTail = 0;
    queue[qTail++] = start;
    while (qHead < qTail) {
      const u = queue[qHead++];
      const neighbors = adj[u];
      for (let k = 0; k < neighbors.length; k++) {
        const nb = neighbors[k];
        if (componentId[nb] < 0) {
          componentId[nb] = cid;
          queue[qTail++] = nb;
        }
      }
    }
  }

  return {
    sourceWidth: sw,
    sourceHeight: sh,
    restLocalX,
    restLocalY,
    restWorldX,
    restWorldY,
    uvX,
    uvY,
    triangles,
    edges: new Uint32Array(edgeList),
    componentId,
    componentCount,
    density,
    expansion: safeExpansion,
  };
}

/**
 * Exact Skyline (Variable-Band) Cholesky Factorization for SPD matrices A = L * L^T.
 */
interface SkylineCholesky {
  n: number;
  firstCol: Int32Array;
  rowPtr: Int32Array;
  L: Float64Array;
}

function buildSkylineStructure(n: number, firstCol: Int32Array): {
  rowPtr: Int32Array;
  vals: Float64Array;
} {
  const rowPtr = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    const fc = Math.max(0, Math.min(i, firstCol[i]));
    firstCol[i] = fc;
    rowPtr[i + 1] = rowPtr[i] + (i - fc + 1);
  }
  return { rowPtr, vals: new Float64Array(rowPtr[n]) };
}

function factorizeSkyline(
  n: number,
  firstCol: Int32Array,
  rowPtr: Int32Array,
  vals: Float64Array
): SkylineCholesky {
  for (let i = 0; i < n; i++) {
    const ci = firstCol[i];
    const ri = rowPtr[i];
    for (let j = ci; j <= i; j++) {
      const cj = firstCol[j];
      const rj = rowPtr[j];
      let sum = vals[ri + (j - ci)];
      const kStart = ci > cj ? ci : cj;
      let idxI = ri + (kStart - ci);
      let idxJ = rj + (kStart - cj);
      for (let k = kStart; k < j; k++) {
        sum -= vals[idxI++] * vals[idxJ++];
      }
      if (i === j) {
        vals[ri + (i - ci)] = Math.sqrt(sum > 1e-12 ? sum : 1e-12);
      } else {
        const diagJ = vals[rj + (j - cj)];
        vals[ri + (j - ci)] = sum / diagJ;
      }
    }
  }
  return { n, firstCol, rowPtr, L: vals };
}

function solveSkyline(chol: SkylineCholesky, rhs: Float64Array, out: Float64Array): void {
  const { n, firstCol, rowPtr, L } = chol;
  for (let i = 0; i < n; i++) {
    const ci = firstCol[i];
    const ri = rowPtr[i];
    let sum = rhs[i];
    let idx = ri;
    for (let j = ci; j < i; j++) {
      sum -= L[idx++] * out[j];
    }
    out[i] = sum / L[ri + (i - ci)];
  }
  for (let i = n - 1; i >= 0; i--) {
    const ci = firstCol[i];
    const ri = rowPtr[i];
    const xi = out[i] / L[ri + (i - ci)];
    out[i] = xi;
    let idx = ri;
    for (let j = ci; j < i; j++) {
      out[j] -= L[idx++] * xi;
    }
  }
}

interface AttachedPin {
  pin: PuppetPin;
  /** Local component vertex indices (0..localV-1) */
  lv0: number;
  lv1: number;
  lv2: number;
  /** Global vertex indices */
  gv0: number;
  gv1: number;
  gv2: number;
  b0: number;
  b1: number;
  b2: number;
  componentId: number;
  hasRotation: boolean;
}

interface CachedComponentSolver {
  localV: number;
  globalVerts: Int32Array;
  localTris: Uint32Array;
  step1Chol: SkylineCholesky;
  step2Chol: SkylineCholesky;
  /** Precomputed local rest coordinates */
  restX: Float64Array;
  restY: Float64Array;
  /** Pin attachment info mapped into local vertex indices */
  pins: Array<{
    lv0: number;
    lv1: number;
    lv2: number;
    b0: number;
    b1: number;
    b2: number;
    hasRotation: boolean;
  }>;
}

interface MeshSolverCacheEntry {
  topoKey: string;
  compSolvers: Map<number, CachedComponentSolver>;
}

const solverCache = new WeakMap<PuppetMeshData, MeshSolverCacheEntry>();

function attachPinToMesh(
  mesh: PuppetMeshData,
  pin: PuppetPin,
  useX: Float32Array = mesh.restWorldX,
  useY: Float32Array = mesh.restWorldY
): { gv0: number; gv1: number; gv2: number; b0: number; b1: number; b2: number; componentId: number } {
  const tris = mesh.triangles;
  let bestTri = 0;
  let bestB0 = 1;
  let bestB1 = 0;
  let bestB2 = 0;
  let bestDistSq = Infinity;

  for (let t = 0; t < tris.length; t += 3) {
    const i0 = tris[t];
    const i1 = tris[t + 1];
    const i2 = tris[t + 2];
    const res = closestPointOnTriangleBary(
      pin.restX,
      pin.restY,
      useX[i0],
      useY[i0],
      useX[i1],
      useY[i1],
      useX[i2],
      useY[i2]
    );
    if (res.distSq < bestDistSq) {
      bestDistSq = res.distSq;
      bestTri = t;
      bestB0 = res.b0;
      bestB1 = res.b1;
      bestB2 = res.b2;
      if (bestDistSq === 0) break;
    }
  }

  const gv0 = tris[bestTri];
  const gv1 = tris[bestTri + 1];
  const gv2 = tris[bestTri + 2];
  return {
    gv0,
    gv1,
    gv2,
    b0: bestB0,
    b1: bestB1,
    b2: bestB2,
    componentId: mesh.componentId[gv0],
  };
}

/**
 * Projects a document-space click `(clickX, clickY)` on the CURRENT deformed mesh
 * back onto the rest mesh so adding a pin to an already-deformed character causes
 * zero sudden snapping or jumping.
 */
export function mapDeformedPointToPuppetRest(
  mesh: PuppetMeshData,
  deformedX: Float32Array,
  deformedY: Float32Array,
  clickX: number,
  clickY: number
): { restX: number; restY: number; inside: boolean; distSq: number } {
  const tris = mesh.triangles;
  let bestTri = 0;
  let bestB0 = 1;
  let bestB1 = 0;
  let bestB2 = 0;
  let bestDistSq = Infinity;

  for (let t = 0; t < tris.length; t += 3) {
    const i0 = tris[t];
    const i1 = tris[t + 1];
    const i2 = tris[t + 2];
    const res = closestPointOnTriangleBary(
      clickX,
      clickY,
      deformedX[i0],
      deformedY[i0],
      deformedX[i1],
      deformedY[i1],
      deformedX[i2],
      deformedY[i2]
    );
    if (res.distSq < bestDistSq) {
      bestDistSq = res.distSq;
      bestTri = t;
      bestB0 = res.b0;
      bestB1 = res.b1;
      bestB2 = res.b2;
      if (bestDistSq === 0) break;
    }
  }

  const i0 = tris[bestTri];
  const i1 = tris[bestTri + 1];
  const i2 = tris[bestTri + 2];
  const restX =
    bestB0 * mesh.restWorldX[i0] + bestB1 * mesh.restWorldX[i1] + bestB2 * mesh.restWorldX[i2];
  const restY =
    bestB0 * mesh.restWorldY[i0] + bestB1 * mesh.restWorldY[i1] + bestB2 * mesh.restWorldY[i2];

  return {
    restX,
    restY,
    inside: bestDistSq === 0,
    distSq: bestDistSq,
  };
}

function buildComponentSolver(
  mesh: PuppetMeshData,
  cid: number,
  compPins: AttachedPin[]
): CachedComponentSolver {
  const globalToLocal = new Int32Array(mesh.restWorldX.length).fill(-1);
  const globalVertsArr: number[] = [];
  for (let v = 0; v < mesh.restWorldX.length; v++) {
    if (mesh.componentId[v] === cid) {
      globalToLocal[v] = globalVertsArr.length;
      globalVertsArr.push(v);
    }
  }
  const localV = globalVertsArr.length;
  const globalVerts = new Int32Array(globalVertsArr);
  const restX = new Float64Array(localV);
  const restY = new Float64Array(localV);
  for (let lv = 0; lv < localV; lv++) {
    const gv = globalVerts[lv];
    restX[lv] = mesh.restWorldX[gv];
    restY[lv] = mesh.restWorldY[gv];
  }

  const localTrisArr: number[] = [];
  for (let t = 0; t < mesh.triangles.length; t += 3) {
    const g0 = mesh.triangles[t];
    if (mesh.componentId[g0] !== cid) continue;
    localTrisArr.push(
      globalToLocal[g0],
      globalToLocal[mesh.triangles[t + 1]],
      globalToLocal[mesh.triangles[t + 2]]
    );
  }
  const localTris = new Uint32Array(localTrisArr);

  const mappedPins = compPins.map((ap) => ({
    lv0: globalToLocal[ap.gv0],
    lv1: globalToLocal[ap.gv1],
    lv2: globalToLocal[ap.gv2],
    b0: ap.b0,
    b1: ap.b1,
    b2: ap.b2,
    hasRotation: ap.hasRotation,
  }));

  // --- Step 1: 2*localV x 2*localV Similarity-Transform Energy Matrix (Igarashi 2005) ---
  const n1 = localV * 2;
  const firstCol1 = new Int32Array(n1);
  for (let i = 0; i < n1; i++) firstCol1[i] = i;

  const touch1 = (r: number, c: number) => {
    const row = r >= c ? r : c;
    const col = r >= c ? c : r;
    if (col < firstCol1[row]) firstCol1[row] = col;
  };

  for (let t = 0; t < localTris.length; t += 3) {
    const v0 = localTris[t];
    const v1 = localTris[t + 1];
    const v2 = localTris[t + 2];
    const dofs = [v0 * 2, v0 * 2 + 1, v1 * 2, v1 * 2 + 1, v2 * 2, v2 * 2 + 1];
    for (let a = 0; a < 6; a++) {
      for (let b = a; b < 6; b++) {
        touch1(dofs[a], dofs[b]);
      }
    }
  }
  for (const mp of mappedPins) {
    const vs = [mp.lv0, mp.lv1, mp.lv2];
    for (let a = 0; a < 3; a++) {
      for (let b = a; b < 3; b++) {
        touch1(vs[a] * 2, vs[b] * 2);
        touch1(vs[a] * 2 + 1, vs[b] * 2 + 1);
      }
    }
  }

  const s1 = buildSkylineStructure(n1, firstCol1);
  const add1 = (r: number, c: number, val: number) => {
    const row = r >= c ? r : c;
    const col = r >= c ? c : r;
    s1.vals[s1.rowPtr[row] + (col - firstCol1[row])] += val;
  };

  // Add tiny Tikhonov regularization for guaranteed SPD even under degenerate pin configs
  for (let i = 0; i < n1; i++) {
    add1(i, i, TIKHONOV_EPS);
  }

  const addLinearResidual1 = (
    idx0: number, c0: number,
    idx1: number, c1: number,
    idx2: number, c2: number,
    idx3: number, c3: number,
    idx4: number, c4: number,
    weight: number
  ) => {
    const idxs = [idx0, idx1, idx2, idx3, idx4];
    const coeffs = [c0, c1, c2, c3, c4];
    for (let a = 0; a < 5; a++) {
      const ca = coeffs[a] * weight;
      if (ca === 0) continue;
      const ra = idxs[a];
      for (let b = a; b < 5; b++) {
        const cb = coeffs[b];
        if (cb === 0) continue;
        add1(ra, idxs[b], ca * cb);
      }
    }
  };

  const triPermWeight = 1 / 3;
  for (let t = 0; t < localTris.length; t += 3) {
    const tri = [localTris[t], localTris[t + 1], localTris[t + 2]];
    for (let p = 0; p < 3; p++) {
      const vi = tri[p];
      const vj = tri[(p + 1) % 3];
      const vk = tri[(p + 2) % 3];
      const ex = restX[vj] - restX[vi];
      const ey = restY[vj] - restY[vi];
      const lenSq = ex * ex + ey * ey;
      if (lenSq < 1e-10) continue;
      const dxk = restX[vk] - restX[vi];
      const dyk = restY[vk] - restY[vi];
      const x01 = (dxk * ex + dyk * ey) / lenSq;
      const y01 = (dxk * -ey + dyk * ex) / lenSq;

      // r_x = x_k - (1 - x01)*x_i - x01*x_j - y01*y_i + y01*y_j
      addLinearResidual1(
        vk * 2, 1,
        vi * 2, -(1 - x01),
        vj * 2, -x01,
        vi * 2 + 1, -y01,
        vj * 2 + 1, y01,
        triPermWeight
      );
      // r_y = y_k - (1 - x01)*y_i - x01*y_j + y01*x_i - y01*x_j
      addLinearResidual1(
        vk * 2 + 1, 1,
        vi * 2 + 1, -(1 - x01),
        vj * 2 + 1, -x01,
        vi * 2, y01,
        vj * 2, -y01,
        triPermWeight
      );
    }
  }

  // Pin barycentric position & optional rotation constraints in Step 1
  for (const mp of mappedPins) {
    const vs = [mp.lv0, mp.lv1, mp.lv2];
    const bs = [mp.b0, mp.b1, mp.b2];
    for (let a = 0; a < 3; a++) {
      for (let b = a; b < 3; b++) {
        const w = PIN_POS_WEIGHT * bs[a] * bs[b];
        add1(vs[a] * 2, vs[b] * 2, w);
        add1(vs[a] * 2 + 1, vs[b] * 2 + 1, w);
      }
      if (mp.hasRotation) {
        add1(vs[a] * 2, vs[a] * 2, PIN_ROT_WEIGHT);
        add1(vs[a] * 2 + 1, vs[a] * 2 + 1, PIN_ROT_WEIGHT);
      }
    }
  }

  const step1Chol = factorizeSkyline(n1, firstCol1, s1.rowPtr, s1.vals);

  // --- Step 2: localV x localV Rigid-Fitting Laplacian Matrix (shared by X and Y) ---
  const firstCol2 = new Int32Array(localV);
  for (let i = 0; i < localV; i++) firstCol2[i] = i;

  const touch2 = (r: number, c: number) => {
    const row = r >= c ? r : c;
    const col = r >= c ? c : r;
    if (col < firstCol2[row]) firstCol2[row] = col;
  };

  for (let t = 0; t < localTris.length; t += 3) {
    const v0 = localTris[t];
    const v1 = localTris[t + 1];
    const v2 = localTris[t + 2];
    touch2(v0, v1);
    touch2(v1, v2);
    touch2(v2, v0);
  }
  for (const mp of mappedPins) {
    touch2(mp.lv0, mp.lv1);
    touch2(mp.lv1, mp.lv2);
    touch2(mp.lv2, mp.lv0);
  }

  const s2 = buildSkylineStructure(localV, firstCol2);
  const add2 = (r: number, c: number, val: number) => {
    const row = r >= c ? r : c;
    const col = r >= c ? c : r;
    s2.vals[s2.rowPtr[row] + (col - firstCol2[row])] += val;
  };

  for (let i = 0; i < localV; i++) {
    add2(i, i, TIKHONOV_EPS);
  }

  // Each triangle's 3 edges contribute ||(v'_b - v'_a) - R_t (v_b - v_a)||^2
  for (let t = 0; t < localTris.length; t += 3) {
    const v0 = localTris[t];
    const v1 = localTris[t + 1];
    const v2 = localTris[t + 2];
    const pairs: [number, number][] = [
      [v0, v1],
      [v1, v2],
      [v2, v0],
    ];
    for (const [a, b] of pairs) {
      add2(a, a, 1);
      add2(b, b, 1);
      add2(a, b, -1);
    }
  }

  for (const mp of mappedPins) {
    const vs = [mp.lv0, mp.lv1, mp.lv2];
    const bs = [mp.b0, mp.b1, mp.b2];
    for (let a = 0; a < 3; a++) {
      for (let b = a; b < 3; b++) {
        add2(vs[a], vs[b], PIN_POS_WEIGHT * bs[a] * bs[b]);
      }
      if (mp.hasRotation) {
        add2(vs[a], vs[a], PIN_ROT_WEIGHT);
      }
    }
  }

  const step2Chol = factorizeSkyline(localV, firstCol2, s2.rowPtr, s2.vals);

  return {
    localV,
    globalVerts,
    localTris,
    step1Chol,
    step2Chol,
    restX,
    restY,
    pins: mappedPins,
  };
}

/**
 * Checks whether a PuppetWarpState produces any non-identity deformation.
 */
export function isPuppetDeformed(puppet: PuppetWarpState | undefined): boolean {
  if (!puppet || puppet.pins.length === 0) return false;
  for (const pin of puppet.pins) {
    if (
      Math.abs(pin.x - pin.restX) > 1e-4 ||
      Math.abs(pin.y - pin.restY) > 1e-4 ||
      Math.abs(pin.rotation) > 1e-4
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Solves As-Rigid-As-Possible (Igarashi 2005 + local-global rigid refinement) Puppet Warp
 * deformation for all vertices of `mesh` given the placed joint `pins` and `rigidity` mode.
 */
export function solvePuppetDeformation(
  mesh: PuppetMeshData,
  pins: PuppetPin[],
  rigidity: PuppetRigidityMode = 'normal'
): PuppetDeformedResult {
  const vertCount = mesh.restWorldX.length;
  const outX = new Float32Array(mesh.restWorldX);
  const outY = new Float32Array(mesh.restWorldY);

  if (pins.length === 0) {
    return { x: outX, y: outY };
  }

  // Short-circuit exact identity when all pins are unmoved & unrotated
  let anyMoved = false;
  let anyDepth = false;
  for (let i = 0; i < pins.length; i++) {
    const p = pins[i];
    if (
      Math.abs(p.x - p.restX) > 1e-4 ||
      Math.abs(p.y - p.restY) > 1e-4 ||
      Math.abs(p.rotation) > 1e-4
    ) {
      anyMoved = true;
    }
    if (p.depth !== 0) anyDepth = true;
  }
  if (!anyMoved && !anyDepth) {
    return { x: outX, y: outY };
  }

  // Attach every pin to its rest triangle & group by connected component
  const compPinMap = new Map<number, AttachedPin[]>();
  const topoParts: string[] = [];
  for (let i = 0; i < pins.length; i++) {
    const p = pins[i];
    const att = attachPinToMesh(mesh, p);
    const hasRotation = Math.abs(p.rotation) > 1e-4;
    const ap: AttachedPin = {
      pin: p,
      lv0: 0,
      lv1: 0,
      lv2: 0,
      gv0: att.gv0,
      gv1: att.gv1,
      gv2: att.gv2,
      b0: att.b0,
      b1: att.b1,
      b2: att.b2,
      componentId: att.componentId,
      hasRotation,
    };
    let list = compPinMap.get(att.componentId);
    if (!list) {
      list = [];
      compPinMap.set(att.componentId, list);
    }
    list.push(ap);
    topoParts.push(
      `${att.gv0},${att.gv1},${att.gv2},${att.b0.toFixed(4)},${att.b1.toFixed(4)},${hasRotation ? 1 : 0}`
    );
  }

  const topoKey = topoParts.join('|');
  let cached = solverCache.get(mesh);
  if (!cached || cached.topoKey !== topoKey) {
    cached = { topoKey, compSolvers: new Map() };
    solverCache.set(mesh, cached);
  }

  const solvedComponents = new Set<number>();

  // Solve each component that has >= 1 pin
  for (const [cid, compPins] of compPinMap.entries()) {
    solvedComponents.add(cid);

    if (compPins.length === 1) {
      // Exact rigid translation + optional pin rotation (zero linear solve cost)
      const p = compPins[0].pin;
      const rad = (p.rotation * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      for (let v = 0; v < vertCount; v++) {
        if (mesh.componentId[v] !== cid) continue;
        const dx = mesh.restWorldX[v] - p.restX;
        const dy = mesh.restWorldY[v] - p.restY;
        outX[v] = p.x + dx * cos - dy * sin;
        outY[v] = p.y + dx * sin + dy * cos;
      }
      continue;
    }

    let solver = cached.compSolvers.get(cid);
    if (!solver) {
      solver = buildComponentSolver(mesh, cid, compPins);
      cached.compSolvers.set(cid, solver);
    }

    const { localV, globalVerts, localTris, step1Chol, step2Chol, restX, restY, pins: mappedPins } =
      solver;

    // --- Step 1 Solve: Scale-Free Similarity Transform ---
    const rhs1 = new Float64Array(localV * 2);
    for (let lv = 0; lv < localV; lv++) {
      rhs1[lv * 2] = TIKHONOV_EPS * restX[lv];
      rhs1[lv * 2 + 1] = TIKHONOV_EPS * restY[lv];
    }

    for (let pi = 0; pi < mappedPins.length; pi++) {
      const mp = mappedPins[pi];
      const pin = compPins[pi].pin;
      const vs = [mp.lv0, mp.lv1, mp.lv2];
      const bs = [mp.b0, mp.b1, mp.b2];
      for (let a = 0; a < 3; a++) {
        const w = PIN_POS_WEIGHT * bs[a];
        rhs1[vs[a] * 2] += w * pin.x;
        rhs1[vs[a] * 2 + 1] += w * pin.y;
      }
      if (mp.hasRotation) {
        const rad = (pin.rotation * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        for (let a = 0; a < 3; a++) {
          const lv = vs[a];
          const dx = restX[lv] - pin.restX;
          const dy = restY[lv] - pin.restY;
          const tx = pin.x + dx * cos - dy * sin;
          const ty = pin.y + dx * sin + dy * cos;
          rhs1[lv * 2] += PIN_ROT_WEIGHT * tx;
          rhs1[lv * 2 + 1] += PIN_ROT_WEIGHT * ty;
        }
      }
    }

    const sol1 = new Float64Array(localV * 2);
    solveSkyline(step1Chol, rhs1, sol1);

    const curX = new Float64Array(localV);
    const curY = new Float64Array(localV);
    for (let lv = 0; lv < localV; lv++) {
      curX[lv] = sol1[lv * 2];
      curY[lv] = sol1[lv * 2 + 1];
    }

    // --- Step 2 Solve: Local-Global Pure Rigid Rotation Fitting ---
    const step2Iters = rigidity === 'distort' ? 0 : rigidity === 'rigid' ? 3 : 1;
    if (step2Iters > 0) {
      const rhsX = new Float64Array(localV);
      const rhsY = new Float64Array(localV);
      const nextX = new Float64Array(localV);
      const nextY = new Float64Array(localV);

      for (let iter = 0; iter < step2Iters; iter++) {
        for (let lv = 0; lv < localV; lv++) {
          rhsX[lv] = TIKHONOV_EPS * restX[lv];
          rhsY[lv] = TIKHONOV_EPS * restY[lv];
        }

        // Fit best pure 2D rotation R_t per triangle and accumulate Laplacian RHS
        for (let t = 0; t < localTris.length; t += 3) {
          const v0 = localTris[t];
          const v1 = localTris[t + 1];
          const v2 = localTris[t + 2];

          const rcx = (restX[v0] + restX[v1] + restX[v2]) / 3;
          const rcy = (restY[v0] + restY[v1] + restY[v2]) / 3;
          const dcx = (curX[v0] + curX[v1] + curX[v2]) / 3;
          const dcy = (curY[v0] + curY[v1] + curY[v2]) / 3;

          const p0x = restX[v0] - rcx; const p0y = restY[v0] - rcy;
          const p1x = restX[v1] - rcx; const p1y = restY[v1] - rcy;
          const p2x = restX[v2] - rcx; const p2y = restY[v2] - rcy;

          const q0x = curX[v0] - dcx; const q0y = curY[v0] - dcy;
          const q1x = curX[v1] - dcx; const q1y = curY[v1] - dcy;
          const q2x = curX[v2] - dcx; const q2y = curY[v2] - dcy;

          const C =
            p0x * q0x + p0y * q0y +
            p1x * q1x + p1y * q1y +
            p2x * q2x + p2y * q2y;
          const S =
            p0x * q0y - p0y * q0x +
            p1x * q1y - p1y * q1x +
            p2x * q2y - p2y * q2x;
          const L = Math.hypot(C, S);
          const cos = L > 1e-8 ? C / L : 1;
          const sin = L > 1e-8 ? S / L : 0;

          // Edge (a -> b): rotated rest edge R_t * (v_b - v_a)
          const addEdgeRhs = (a: number, b: number) => {
            const ex = restX[b] - restX[a];
            const ey = restY[b] - restY[a];
            const rx = cos * ex - sin * ey;
            const ry = sin * ex + cos * ey;
            rhsX[a] -= rx;
            rhsX[b] += rx;
            rhsY[a] -= ry;
            rhsY[b] += ry;
          };
          addEdgeRhs(v0, v1);
          addEdgeRhs(v1, v2);
          addEdgeRhs(v2, v0);
        }

        // Pin position & rotation constraints in Step 2
        for (let pi = 0; pi < mappedPins.length; pi++) {
          const mp = mappedPins[pi];
          const pin = compPins[pi].pin;
          const vs = [mp.lv0, mp.lv1, mp.lv2];
          const bs = [mp.b0, mp.b1, mp.b2];
          for (let a = 0; a < 3; a++) {
            const w = PIN_POS_WEIGHT * bs[a];
            rhsX[vs[a]] += w * pin.x;
            rhsY[vs[a]] += w * pin.y;
          }
          if (mp.hasRotation) {
            const rad = (pin.rotation * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            for (let a = 0; a < 3; a++) {
              const lv = vs[a];
              const dx = restX[lv] - pin.restX;
              const dy = restY[lv] - pin.restY;
              rhsX[lv] += PIN_ROT_WEIGHT * (pin.x + dx * cos - dy * sin);
              rhsY[lv] += PIN_ROT_WEIGHT * (pin.y + dx * sin + dy * cos);
            }
          }
        }

        solveSkyline(step2Chol, rhsX, nextX);
        solveSkyline(step2Chol, rhsY, nextY);
        curX.set(nextX);
        curY.set(nextY);
      }
    }

    for (let lv = 0; lv < localV; lv++) {
      const gv = globalVerts[lv];
      outX[gv] = curX[lv];
      outY[gv] = curY[lv];
    }
  }

  // Handle unpinned disconnected islands (e.g. detached hair highlights / sparkles / eyebrows):
  // rigidly follow the local rigid frame of the closest triangle belonging to a pinned component.
  if (solvedComponents.size > 0 && solvedComponents.size < mesh.componentCount) {
    for (let cid = 0; cid < mesh.componentCount; cid++) {
      if (solvedComponents.has(cid)) continue;

      let cx = 0;
      let cy = 0;
      let count = 0;
      for (let v = 0; v < vertCount; v++) {
        if (mesh.componentId[v] === cid) {
          cx += mesh.restWorldX[v];
          cy += mesh.restWorldY[v];
          count++;
        }
      }
      if (count === 0) continue;
      cx /= count;
      cy /= count;

      // Find nearest solved triangle to island centroid
      let bestTri = -1;
      let bestDistSq = Infinity;
      const tris = mesh.triangles;
      for (let t = 0; t < tris.length; t += 3) {
        const i0 = tris[t];
        if (!solvedComponents.has(mesh.componentId[i0])) continue;
        const i1 = tris[t + 1];
        const i2 = tris[t + 2];
        const tcx = (mesh.restWorldX[i0] + mesh.restWorldX[i1] + mesh.restWorldX[i2]) / 3;
        const tcy = (mesh.restWorldY[i0] + mesh.restWorldY[i1] + mesh.restWorldY[i2]) / 3;
        const dSq = (cx - tcx) * (cx - tcx) + (cy - tcy) * (cy - tcy);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestTri = t;
        }
      }

      if (bestTri >= 0) {
        const i0 = tris[bestTri];
        const i1 = tris[bestTri + 1];
        const i2 = tris[bestTri + 2];
        const rcx = (mesh.restWorldX[i0] + mesh.restWorldX[i1] + mesh.restWorldX[i2]) / 3;
        const rcy = (mesh.restWorldY[i0] + mesh.restWorldY[i1] + mesh.restWorldY[i2]) / 3;
        const dcx = (outX[i0] + outX[i1] + outX[i2]) / 3;
        const dcy = (outY[i0] + outY[i1] + outY[i2]) / 3;

        const p0x = mesh.restWorldX[i0] - rcx; const p0y = mesh.restWorldY[i0] - rcy;
        const p1x = mesh.restWorldX[i1] - rcx; const p1y = mesh.restWorldY[i1] - rcy;
        const p2x = mesh.restWorldX[i2] - rcx; const p2y = mesh.restWorldY[i2] - rcy;

        const q0x = outX[i0] - dcx; const q0y = outY[i0] - dcy;
        const q1x = outX[i1] - dcx; const q1y = outY[i1] - dcy;
        const q2x = outX[i2] - dcx; const q2y = outY[i2] - dcy;

        const C = p0x * q0x + p0y * q0y + p1x * q1x + p1y * q1y + p2x * q2x + p2y * q2y;
        const S = p0x * q0y - p0y * q0x + p1x * q1y - p1y * q1x + p2x * q2y - p2y * q2x;
        const L = Math.hypot(C, S);
        const cos = L > 1e-8 ? C / L : 1;
        const sin = L > 1e-8 ? S / L : 0;

        for (let v = 0; v < vertCount; v++) {
          if (mesh.componentId[v] !== cid) continue;
          const rx = mesh.restWorldX[v] - rcx;
          const ry = mesh.restWorldY[v] - rcy;
          outX[v] = dcx + rx * cos - ry * sin;
          outY[v] = dcy + rx * sin + ry * cos;
        }
      }
    }
  }

  // Optional back-to-front triangle ordering when any pin has a non-zero stacking depth
  let triOrder: Uint32Array | undefined;
  if (anyDepth) {
    const triCount = mesh.triangles.length / 3;
    const depths = new Float32Array(triCount);
    const order = new Uint32Array(triCount);
    for (let ti = 0; ti < triCount; ti++) {
      order[ti] = ti;
      const i0 = mesh.triangles[ti * 3];
      const i1 = mesh.triangles[ti * 3 + 1];
      const i2 = mesh.triangles[ti * 3 + 2];
      const tx = (mesh.restWorldX[i0] + mesh.restWorldX[i1] + mesh.restWorldX[i2]) / 3;
      const ty = (mesh.restWorldY[i0] + mesh.restWorldY[i1] + mesh.restWorldY[i2]) / 3;

      let wSum = 0;
      let dSum = 0;
      for (let pi = 0; pi < pins.length; pi++) {
        const p = pins[pi];
        const dx = tx - p.restX;
        const dy = ty - p.restY;
        const w = 1 / (dx * dx + dy * dy + 1e-3);
        wSum += w;
        dSum += w * p.depth;
      }
      depths[ti] = wSum > 0 ? dSum / wSum : 0;
    }
    order.sort((a, b) => depths[a] - depths[b]);
    triOrder = order;
  }

  return { x: outX, y: outY, triOrder };
}

/**
 * Calculates tight integer bounding box of deformed vertex coordinates.
 */
export function getDeformedMeshBounds(xs: Float32Array, ys: Float32Array): PuppetMeshBounds {
  const n = xs.length;
  if (n === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = xs[0];
  let maxX = xs[0];
  let minY = ys[0];
  let maxY = ys[0];
  for (let i = 1; i < n; i++) {
    const x = xs[i];
    const y = ys[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const minXF = Math.floor(minX);
  const minYF = Math.floor(minY);
  const maxXC = Math.ceil(maxX);
  const maxYC = Math.ceil(maxY);
  return {
    minX: minXF,
    minY: minYF,
    maxX: maxXC,
    maxY: maxYC,
    width: Math.max(1, maxXC - minXF),
    height: Math.max(1, maxYC - minYF),
  };
}

/**
 * Creates a fresh PuppetWarpState with silhouette mesh fitted to the given rest quad.
 */
export function createInitialPuppetState(
  sourcePixels: PixelBuffer | undefined,
  sourceWidth: number,
  sourceHeight: number,
  quad: [Point2D, Point2D, Point2D, Point2D],
  options?: {
    density?: PuppetMeshDensity;
    expansion?: number;
    rigidity?: PuppetRigidityMode;
    showMesh?: boolean;
  }
): PuppetWarpState {
  const density = options?.density ?? 'normal';
  const expansion = options?.expansion ?? 6;
  const rigidity = options?.rigidity ?? 'normal';
  const showMesh = options?.showMesh ?? true;
  const mesh = buildPuppetMesh(sourcePixels, sourceWidth, sourceHeight, quad, density, expansion);
  return {
    pins: [],
    selectedPinId: null,
    rigidity,
    density,
    expansion,
    showMesh,
    mesh,
  };
}

/**
 * Ensures `puppet.mesh` is populated and matches current density/expansion settings.
 */
export function ensurePuppetMesh(
  puppet: PuppetWarpState | undefined,
  sourcePixels: PixelBuffer | undefined,
  sourceWidth: number,
  sourceHeight: number,
  quad: [Point2D, Point2D, Point2D, Point2D]
): PuppetMeshData {
  if (
    puppet?.mesh &&
    puppet.mesh.sourceWidth === sourceWidth &&
    puppet.mesh.sourceHeight === sourceHeight &&
    puppet.mesh.density === puppet.density &&
    puppet.mesh.expansion === puppet.expansion
  ) {
    return puppet.mesh;
  }
  return buildPuppetMesh(
    sourcePixels,
    sourceWidth,
    sourceHeight,
    quad,
    puppet?.density ?? 'normal',
    puppet?.expansion ?? 6
  );
}

/**
 * Mirrors an active PuppetMeshData horizontally or vertically around `mid` without losing UVs.
 */
export function flipPuppetMesh(
  mesh: PuppetMeshData,
  axis: 'horizontal' | 'vertical',
  mid: number
): PuppetMeshData {
  const restWorldX = new Float32Array(mesh.restWorldX);
  const restWorldY = new Float32Array(mesh.restWorldY);
  if (axis === 'horizontal') {
    for (let i = 0; i < restWorldX.length; i++) restWorldX[i] = 2 * mid - restWorldX[i];
  } else {
    for (let i = 0; i < restWorldY.length; i++) restWorldY[i] = 2 * mid - restWorldY[i];
  }
  return {
    ...mesh,
    restWorldX,
    restWorldY,
  };
}
