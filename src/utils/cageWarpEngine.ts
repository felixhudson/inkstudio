import { CagePoint, CageTransformState, Point2D } from '../types/editor';
import type { PixelBuffer } from './transformResampler';

export interface CageMeshEvaluation {
  cols: number;
  rows: number;
  deformedX: Float32Array;
  deformedY: Float32Array;
  uvX: Float32Array;
  uvY: Float32Array;
  triangles: Uint32Array;
  edges: Uint32Array;
}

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
 * Ray-casting point-in-polygon test with inclusive boundary tolerance.
 */
export function isPointInPolygon(
  px: number,
  py: number,
  poly: ReadonlyArray<{ x: number; y: number }>,
  edgeTol = 1e-4
): boolean {
  const n = poly.length;
  if (n < 3) return false;
  const tolSq = edgeTol * edgeTol;

  // Check if point lies on/near any boundary edge first
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = poly[j].x;
    const ay = poly[j].y;
    const bx = poly[i].x;
    const by = poly[i].y;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const qx = ax + t * dx;
    const qy = ay + t * dy;
    if ((px - qx) * (px - qx) + (py - qy) * (py - qy) <= tolSq) {
      return true;
    }
  }

  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Computes 2D Mean Value Coordinates (Hormann & Floater 2006) for a point (px, py)
 * relative to a simple closed polygon `restPoly` (convex OR concave).
 * Writes normalized weights into `outWeights` (length >= restPoly.length).
 */
export function computeMeanValueWeights(
  px: number,
  py: number,
  restPoly: ReadonlyArray<{ x: number; y: number }>,
  outWeights: Float64Array
): boolean {
  const n = restPoly.length;
  if (n < 3) return false;

  const eps = 1e-7;
  const sx = new Float64Array(n);
  const sy = new Float64Array(n);
  const r = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const dx = restPoly[i].x - px;
    const dy = restPoly[i].y - py;
    sx[i] = dx;
    sy[i] = dy;
    const dist = Math.hypot(dx, dy);
    r[i] = dist;
    if (dist < eps) {
      for (let k = 0; k < n; k++) outWeights[k] = 0;
      outWeights[i] = 1;
      return true;
    }
  }

  const tanHalf = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ri = r[i];
    const rj = r[j];
    const A = sx[i] * sy[j] - sy[i] * sx[j]; // r_i * r_j * sin(alpha)
    const D = sx[i] * sx[j] + sy[i] * sy[j]; // r_i * r_j * cos(alpha)

    // Point lies directly on segment (i, j)
    if (Math.abs(A) < eps * ri * rj && D < 0) {
      for (let k = 0; k < n; k++) outWeights[k] = 0;
      const denom = ri + rj;
      outWeights[i] = rj / denom;
      outWeights[j] = ri / denom;
      return true;
    }

    // Numerically stable half-angle tangent across (-pi, pi) with zero cancellation
    if (D >= 0) {
      const denom = ri * rj + D;
      tanHalf[i] = denom > 1e-14 ? A / denom : 0;
    } else {
      tanHalf[i] = Math.abs(A) > 1e-14 ? (ri * rj - D) / A : 0;
    }
  }

  let wSum = 0;
  for (let i = 0; i < n; i++) {
    const prev = (i - 1 + n) % n;
    const w = (tanHalf[prev] + tanHalf[i]) / r[i];
    outWeights[i] = w;
    wSum += w;
  }

  if (Math.abs(wSum) < 1e-12 || !Number.isFinite(wSum)) {
    return false;
  }

  const invSum = 1 / wSum;
  for (let i = 0; i < n; i++) {
    outWeights[i] *= invSum;
  }
  return true;
}

/**
 * Andrew's Monotone Chain 2D Convex Hull.
 */
function computeConvexHull(pts: Point2D[]): Point2D[] {
  if (pts.length <= 3) return pts.map((p) => ({ ...p }));
  const sorted = [...pts].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Simplifies a closed convex polygon to at most `maxVerts` vertices by greedily removing
 * the vertex whose removal adds the smallest exterior bulge (or least area change) while
 * keeping all original hull vertices inside (expanding adjacent edges outward slightly).
 */
function simplifyHullToVertexCount(hull: Point2D[], maxVerts = 10): Point2D[] {
  const pts = hull.map((p) => ({ ...p }));
  while (pts.length > maxVerts && pts.length > 4) {
    let bestIdx = 0;
    let minArea = Infinity;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const area = Math.abs(
        (curr.x - prev.x) * (next.y - prev.y) - (curr.y - prev.y) * (next.x - prev.x)
      );
      if (area < minArea) {
        minArea = area;
        bestIdx = i;
      }
    }
    pts.splice(bestIdx, 1);
  }
  return pts;
}

/**
 * Generates an automatic tight padded silhouette cage (8–10 vertices) in document space
 * around the artwork's opaque silhouette, ready for immediate Cage Transform deformation.
 */
export function buildAutoCagePoints(
  sourcePixels: PixelBuffer | undefined,
  sourceWidth: number,
  sourceHeight: number,
  quad: [Point2D, Point2D, Point2D, Point2D]
): CagePoint[] {
  const sw = Math.max(1, sourceWidth);
  const sh = Math.max(1, sourceHeight);

  // Sample extreme left/right opaque pixels per scanline for O(W*H) exact hull input
  const samplePts: Point2D[] = [];
  if (sourcePixels && sourcePixels.data.length >= sw * sh * 4) {
    const data = sourcePixels.data;
    const yStep = Math.max(1, Math.floor(sh / 256));
    for (let y = 0; y < sh; y += yStep) {
      const rowOff = y * sw * 4;
      let left = -1;
      let right = -1;
      for (let x = 0; x < sw; x++) {
        if (data[rowOff + (x << 2) + 3] > 2) {
          left = x;
          break;
        }
      }
      if (left >= 0) {
        for (let x = sw - 1; x >= left; x--) {
          if (data[rowOff + (x << 2) + 3] > 2) {
            right = x;
            break;
          }
        }
        samplePts.push({ x: left, y });
        if (right > left) samplePts.push({ x: right + 1, y: y + 1 });
      }
    }
  }

  let localCage: Point2D[];
  const hull = samplePts.length >= 3 ? computeConvexHull(samplePts) : [];

  // Check if hull covers almost the entire box (>= 88% area); if so use clean 8-point box cage
  const polyArea = (poly: Point2D[]) => {
    let a = 0;
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      a += poly[i].x * poly[j].y - poly[j].x * poly[i].y;
    }
    return Math.abs(a) * 0.5;
  };

  if (hull.length < 4 || polyArea(hull) > sw * sh * 0.88) {
    // 8-point padded bounding cage (4 corners + 4 edge midpoints)
    const padX = Math.max(4, sw * 0.04);
    const padY = Math.max(4, sh * 0.04);
    localCage = [
      { x: -padX, y: -padY },
      { x: sw * 0.5, y: -padY },
      { x: sw + padX, y: -padY },
      { x: sw + padX, y: sh * 0.5 },
      { x: sw + padX, y: sh + padY },
      { x: sw * 0.5, y: sh + padY },
      { x: -padX, y: sh + padY },
      { x: -padX, y: sh * 0.5 },
    ];
  } else {
    const simplified = simplifyHullToVertexCount(hull, 10);
    // Compute centroid and expand outward so every opaque pixel lies strictly inside the cage
    let cx = 0;
    let cy = 0;
    for (const p of simplified) {
      cx += p.x;
      cy += p.y;
    }
    cx /= simplified.length;
    cy /= simplified.length;

    const pad = Math.max(8, Math.max(sw, sh) * 0.06);
    localCage = simplified.map((p) => {
      const dx = p.x - cx;
      const dy = p.y - cy;
      const len = Math.hypot(dx, dy) || 1;
      return {
        x: p.x + (dx / len) * pad,
        y: p.y + (dy / len) * pad,
      };
    });

    // Guarantee at least 6 vertices by subdividing longest edges if hull was a simple quad/triangle
    while (localCage.length < 6) {
      let bestEdge = 0;
      let maxLenSq = -1;
      for (let i = 0; i < localCage.length; i++) {
        const j = (i + 1) % localCage.length;
        const dx = localCage[j].x - localCage[i].x;
        const dy = localCage[j].y - localCage[i].y;
        const lSq = dx * dx + dy * dy;
        if (lSq > maxLenSq) {
          maxLenSq = lSq;
          bestEdge = i;
        }
      }
      const a = localCage[bestEdge];
      const b = localCage[(bestEdge + 1) % localCage.length];
      localCage.splice(bestEdge + 1, 0, { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 });
    }
  }

  return localCage.map((pt, idx) => {
    const world = evalBilinearQuad(quad, pt.x / sw, pt.y / sh);
    return {
      id: `cage-${idx + 1}`,
      restX: world.x,
      restY: world.y,
      x: world.x,
      y: world.y,
    };
  });
}

/**
 * Creates default CageTransformState with an auto-fitted closed silhouette cage.
 */
export function createInitialCageState(
  sourcePixels: PixelBuffer | undefined,
  sourceWidth: number,
  sourceHeight: number,
  quad: [Point2D, Point2D, Point2D, Point2D]
): CageTransformState {
  return {
    points: buildAutoCagePoints(sourcePixels, sourceWidth, sourceHeight, quad),
    closed: true,
    phase: 'deform',
    selectedPointId: null,
    showMesh: false,
  };
}

/**
 * Checks whether a CageTransformState produces any non-identity warp.
 */
export function isCageDeformed(cage: CageTransformState | undefined): boolean {
  if (!cage || !cage.closed || cage.points.length < 3) return false;
  for (const pt of cage.points) {
    if (Math.abs(pt.x - pt.restX) > 1e-4 || Math.abs(pt.y - pt.restY) > 1e-4) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates Cage Transform onto an adaptive subdivided triangle mesh over `quad`
 * using Hormann-Floater Mean Value Coordinates. Vertices outside a custom sub-cage
 * remain anchored at their rest positions.
 */
export function evaluateCageMesh(
  sourceWidth: number,
  sourceHeight: number,
  quad: [Point2D, Point2D, Point2D, Point2D],
  cage: CageTransformState,
  highQuality = false
): CageMeshEvaluation {
  const sw = Math.max(1, sourceWidth);
  const sh = Math.max(1, sourceHeight);
  const maxSub = highQuality ? 52 : 34;
  const minSub = highQuality ? 20 : 14;
  const aspect = sw / sh;
  let cols: number;
  let rows: number;
  if (aspect >= 1) {
    cols = Math.max(minSub, Math.min(maxSub, Math.ceil(sw / (highQuality ? 20 : 32))));
    rows = Math.max(minSub, Math.min(maxSub, Math.round(cols / aspect)));
  } else {
    rows = Math.max(minSub, Math.min(maxSub, Math.ceil(sh / (highQuality ? 20 : 32))));
    cols = Math.max(minSub, Math.min(maxSub, Math.round(rows * aspect)));
  }

  const vCols = cols + 1;
  const vRows = rows + 1;
  const vertCount = vCols * vRows;

  const deformedX = new Float32Array(vertCount);
  const deformedY = new Float32Array(vertCount);
  const uvX = new Float32Array(vertCount);
  const uvY = new Float32Array(vertCount);

  const canDeform = cage.closed && cage.points.length >= 3 && isCageDeformed(cage);
  const restPoly = canDeform ? cage.points.map((p) => ({ x: p.restX, y: p.restY })) : [];
  const weights = canDeform ? new Float64Array(cage.points.length) : new Float64Array(0);

  let vi = 0;
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      uvX[vi] = u;
      uvY[vi] = v;
      const rest = evalBilinearQuad(quad, u, v);
      if (
        canDeform &&
        isPointInPolygon(rest.x, rest.y, restPoly, 1e-2) &&
        computeMeanValueWeights(rest.x, rest.y, restPoly, weights)
      ) {
        let nx = 0;
        let ny = 0;
        for (let k = 0; k < cage.points.length; k++) {
          const wk = weights[k];
          nx += wk * cage.points[k].x;
          ny += wk * cage.points[k].y;
        }
        deformedX[vi] = nx;
        deformedY[vi] = ny;
      } else {
        deformedX[vi] = rest.x;
        deformedY[vi] = rest.y;
      }
      vi++;
    }
  }

  const triCount = rows * cols * 2;
  const triangles = new Uint32Array(triCount * 3);
  let ti = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i00 = r * vCols + c;
      const i10 = i00 + 1;
      const i01 = i00 + vCols;
      const i11 = i01 + 1;
      // Alternating diagonals keep deformation isotropic
      if (((r + c) & 1) === 0) {
        triangles[ti++] = i00; triangles[ti++] = i10; triangles[ti++] = i11;
        triangles[ti++] = i00; triangles[ti++] = i11; triangles[ti++] = i01;
      } else {
        triangles[ti++] = i00; triangles[ti++] = i10; triangles[ti++] = i01;
        triangles[ti++] = i10; triangles[ti++] = i11; triangles[ti++] = i01;
      }
    }
  }

  // Coarse grid wireframe edges (every 2nd line) for clean optional mesh preview
  const edgeArr: number[] = [];
  const stride = Math.max(1, Math.floor(Math.max(rows, cols) / 14));
  for (let r = 0; r <= rows; r += stride) {
    for (let c = 0; c < cols; c++) {
      edgeArr.push(r * vCols + c, r * vCols + c + 1);
    }
  }
  for (let c = 0; c <= cols; c += stride) {
    for (let r = 0; r < rows; r++) {
      edgeArr.push(r * vCols + c, (r + 1) * vCols + c);
    }
  }

  return {
    cols,
    rows,
    deformedX,
    deformedY,
    uvX,
    uvY,
    triangles,
    edges: new Uint32Array(edgeArr),
  };
}
