import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Point2D, PuppetPin, TransformSession } from '../../types/editor';
import {
  buildPuppetMesh,
  createInitialPuppetState,
  getDeformedMeshBounds,
  isPuppetDeformed,
  mapDeformedPointToPuppetRest,
  solvePuppetDeformation,
} from '../puppetWarpEngine';
import {
  buildAutoCagePoints,
  computeMeanValueWeights,
  createInitialCageState,
  evaluateCageMesh,
  isCageDeformed,
  isPointInPolygon,
} from '../cageWarpEngine';
import {
  createDefaultMeshPoints,
  createDefaultPerspectiveQuad,
  processDeformedTrianglesTransformChunks,
  rasterizeTrianglesCpuLanczos3,
} from '../transformEngine';
import {
  flipTransformSession,
  releaseTransformSessionCanvases,
  resetTransformSession,
  switchTransformSessionMode,
} from '../transformModeTransition';

class MockImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  constructor(dataOrW: Uint8ClampedArray | number, widthOrH: number, height?: number) {
    if (typeof dataOrW === 'number') {
      this.width = dataOrW;
      this.height = widthOrH;
      this.data = new Uint8ClampedArray(this.width * this.height * 4);
    } else {
      this.data = dataOrW;
      this.width = widthOrH;
      this.height = height ?? Math.floor(dataOrW.length / (4 * widthOrH));
    }
  }
}

class MockCanvas {
  private _w = 0;
  private _h = 0;
  pixels = new Uint8ClampedArray(0);
  released = false;

  get width() {
    return this._w;
  }
  set width(v: number) {
    this._w = Math.max(0, Math.floor(v));
    if (this._w === 0) this.released = true;
    this.pixels = new Uint8ClampedArray(this._w * this._h * 4);
  }
  get height() {
    return this._h;
  }
  set height(v: number) {
    this._h = Math.max(0, Math.floor(v));
    if (this._h === 0) this.released = true;
    this.pixels = new Uint8ClampedArray(this._w * this._h * 4);
  }

  getContext(type: string) {
    if (type !== '2d') return null;
    const self = this;
    return {
      createImageData(w: number, h: number) {
        return new MockImageData(w, h);
      },
      putImageData(img: MockImageData, dx = 0, dy = 0) {
        for (let y = 0; y < img.height; y++) {
          const ty = dy + y;
          if (ty < 0 || ty >= self._h) continue;
          for (let x = 0; x < img.width; x++) {
            const tx = dx + x;
            if (tx < 0 || tx >= self._w) continue;
            const sOff = (y * img.width + x) * 4;
            const dOff = (ty * self._w + tx) * 4;
            self.pixels[dOff] = img.data[sOff];
            self.pixels[dOff + 1] = img.data[sOff + 1];
            self.pixels[dOff + 2] = img.data[sOff + 2];
            self.pixels[dOff + 3] = img.data[sOff + 3];
          }
        }
      },
      getImageData(sx: number, sy: number, sw: number, sh: number) {
        const out = new Uint8ClampedArray(sw * sh * 4);
        for (let y = 0; y < sh; y++) {
          const py = sy + y;
          if (py < 0 || py >= self._h) continue;
          for (let x = 0; x < sw; x++) {
            const px = sx + x;
            if (px < 0 || px >= self._w) continue;
            const sOff = (py * self._w + px) * 4;
            const dOff = (y * sw + x) * 4;
            out[dOff] = self.pixels[sOff];
            out[dOff + 1] = self.pixels[sOff + 1];
            out[dOff + 2] = self.pixels[sOff + 2];
            out[dOff + 3] = self.pixels[sOff + 3];
          }
        }
        return new MockImageData(out, sw, sh);
      },
    };
  }
}

function makePaintedBuffer(
  w: number,
  h: number,
  painter: (x: number, y: number) => [number, number, number, number]
): { canvas: HTMLCanvasElement; pixels: { data: Uint8ClampedArray; width: number; height: number } } {
  const canvas = new MockCanvas();
  canvas.width = w;
  canvas.height = h;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = painter(x, y);
      const off = (y * w + x) * 4;
      data[off] = r;
      data[off + 1] = g;
      data[off + 2] = b;
      data[off + 3] = a;
    }
  }
  canvas.pixels.set(data);
  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    pixels: { data, width: w, height: h },
  };
}

function makeSession(
  x: number,
  y: number,
  w: number,
  h: number,
  painter: (px: number, py: number) => [number, number, number, number]
): TransformSession {
  const { canvas, pixels } = makePaintedBuffer(w, h, painter);
  const quad = createDefaultPerspectiveQuad(x, y, w, h, 0);
  return {
    active: true,
    layerId: 'layer-1',
    sourceCanvas: canvas,
    sourcePixels: pixels,
    bounds: { x, y, width: w, height: h },
    x,
    y,
    width: w,
    height: h,
    rotation: 0,
    flipH: false,
    flipV: false,
    mode: 'affine',
    perspectiveQuad: quad,
    meshCols: 4,
    meshRows: 4,
    meshPoints: createDefaultMeshPoints(quad, 4, 4),
  };
}

/** Paints a stylized character silhouette (head, neck, torso, right arm separated from torso by gap) */
function paintCharacterSilhouette(x: number, y: number): [number, number, number, number] {
  // Head circle centered at (100, 35), r=20
  if (Math.hypot(x - 100, y - 35) <= 20) return [240, 200, 175, 255];
  // Neck: x in [92..108], y in [50..66]
  if (x >= 92 && x <= 108 && y >= 50 && y <= 66) return [230, 185, 160, 255];
  // Torso: x in [76..124], y in [64..160]
  if (x >= 76 && x <= 124 && y >= 64 && y <= 160) return [70, 95, 190, 255];
  // Shoulder bridge to right arm: x in [120..158], y in [66..84]
  if (x >= 120 && x <= 158 && y >= 66 && y <= 84) return [190, 70, 90, 255];
  // Hanging right arm: x in [142..158], y in [66..158] (18px clear gap from torso at x=125..141!)
  if (x >= 142 && x <= 158 && y >= 66 && y <= 158) return [210, 75, 95, 255];
  return [0, 0, 0, 0];
}

describe('Puppet Warp ARAP Engine', () => {
  it('builds a silhouette-conforming equilateral mesh respecting density and separating disconnected islands', () => {
    const { pixels } = makePaintedBuffer(200, 200, (x, y) => {
      // Main character silhouette + floating detached sparkle at (25, 25)
      if (Math.hypot(x - 25, y - 25) <= 8) return [255, 230, 80, 255];
      return paintCharacterSilhouette(x, y);
    });
    const quad = createDefaultPerspectiveQuad(0, 0, 200, 200, 0);

    const coarse = buildPuppetMesh(pixels, 200, 200, quad, 'coarse', 4);
    const normal = buildPuppetMesh(pixels, 200, 200, quad, 'normal', 4);
    const fine = buildPuppetMesh(pixels, 200, 200, quad, 'fine', 4);

    expect(coarse.restWorldX.length).toBeLessThan(normal.restWorldX.length);
    expect(normal.restWorldX.length).toBeLessThan(fine.restWorldX.length);
    expect(normal.triangles.length).toBeGreaterThan(30);
    expect(normal.componentCount).toBe(2); // Main character + floating sparkle
  });

  it('produces exact identity with 0 pins or unmoved pins, and exact rigid transform with 1 pin', () => {
    const { pixels } = makePaintedBuffer(200, 200, paintCharacterSilhouette);
    const quad = createDefaultPerspectiveQuad(10, 20, 200, 200, 0);
    const mesh = buildPuppetMesh(pixels, 200, 200, quad, 'normal', 4);

    // 0 pins -> exact identity
    const res0 = solvePuppetDeformation(mesh, [], 'normal');
    for (let i = 0; i < mesh.restWorldX.length; i++) {
      expect(res0.x[i]).toBe(mesh.restWorldX[i]);
      expect(res0.y[i]).toBe(mesh.restWorldY[i]);
    }

    // 1 pin moved by (+30, -15) and rotated 90 deg -> exact rigid motion
    const pin1: PuppetPin = {
      id: 'p1',
      restX: 110,
      restY: 120,
      x: 140,
      y: 105,
      rotation: 90,
      depth: 0,
    };
    const res1 = solvePuppetDeformation(mesh, [pin1], 'normal');
    for (let i = 0; i < mesh.restWorldX.length; i++) {
      const dx = mesh.restWorldX[i] - pin1.restX;
      const dy = mesh.restWorldY[i] - pin1.restY;
      // 90 deg CW in y-down: (dx, dy) -> (-dy, dx)
      expect(res1.x[i]).toBeCloseTo(pin1.x - dy, 3);
      expect(res1.y[i]).toBeCloseTo(pin1.y + dx, 3);
    }
  });

  it('articulates 6 character joint pins smoothly, isolates limbs across transparent gaps, and preserves rigidity', () => {
    const { pixels } = makePaintedBuffer(200, 200, paintCharacterSilhouette);
    const quad = createDefaultPerspectiveQuad(0, 0, 200, 200, 0);
    const mesh = buildPuppetMesh(pixels, 200, 200, quad, 'normal', 3);

    // Place 6 joint pins: head, neck, torso-hip, shoulder, elbow, wrist
    const pins: PuppetPin[] = [
      { id: 'head', restX: 100, restY: 32, x: 100, y: 32, rotation: 0, depth: 0 },
      { id: 'neck', restX: 100, restY: 58, x: 100, y: 58, rotation: 0, depth: 0 },
      { id: 'hip', restX: 100, restY: 145, x: 100, y: 145, rotation: 0, depth: 0 },
      { id: 'shoulder', restX: 148, restY: 75, x: 148, y: 75, rotation: 0, depth: 0 },
      { id: 'elbow', restX: 150, restY: 112, x: 150, y: 112, rotation: 0, depth: 0 },
      // Bend the wrist outward to the right & up by (+30, -15)
      { id: 'wrist', restX: 150, restY: 150, x: 180, y: 135, rotation: 0, depth: 0 },
    ];

    const solvedNormal = solvePuppetDeformation(mesh, pins, 'normal');
    const solvedRigid = solvePuppetDeformation(mesh, pins, 'rigid');
    const solvedDistort = solvePuppetDeformation(mesh, pins, 'distort');

    // Helper: find nearest mesh vertex to (x, y)
    const nearestVertex = (qx: number, qy: number) => {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < mesh.restWorldX.length; i++) {
        const d = Math.hypot(mesh.restWorldX[i] - qx, mesh.restWorldY[i] - qy);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    };

    // 1. Wrist vertex moved strongly toward target (+30, -15)
    const wristV = nearestVertex(150, 150);
    expect(solvedNormal.x[wristV] - mesh.restWorldX[wristV]).toBeGreaterThan(22);
    expect(solvedNormal.y[wristV] - mesh.restWorldY[wristV]).toBeLessThan(-10);

    // 2. Adjacent lower-right torso (118, 145) across the transparent gap stayed anchored!
    const torsoEdgeV = nearestVertex(118, 145);
    const torsoDrift = Math.hypot(
      solvedNormal.x[torsoEdgeV] - mesh.restWorldX[torsoEdgeV],
      solvedNormal.y[torsoEdgeV] - mesh.restWorldY[torsoEdgeV]
    );
    expect(torsoDrift).toBeLessThan(1.5);

    // 3. Head stayed anchored while arm moved
    const headV = nearestVertex(100, 32);
    const headDrift = Math.hypot(
      solvedNormal.x[headV] - mesh.restWorldX[headV],
      solvedNormal.y[headV] - mesh.restWorldY[headV]
    );
    expect(headDrift).toBeLessThan(1.0);

    // 4. Rigid mode preserves triangle edge lengths better than Distort under stretch
    const stretchPins = pins.map((p) =>
      p.id === 'wrist' ? { ...p, x: 150, y: 185 } : p
    );
    const rigidStretch = solvePuppetDeformation(mesh, stretchPins, 'rigid');
    const distortStretch = solvePuppetDeformation(mesh, stretchPins, 'distort');

    // Measure average triangle area scale deviation on forearm triangles (x > 135, y > 110)
    const avgAreaError = (sx: Float32Array, sy: Float32Array) => {
      let errSum = 0;
      let count = 0;
      for (let t = 0; t < mesh.triangles.length; t += 3) {
        const a = mesh.triangles[t];
        const b = mesh.triangles[t + 1];
        const c = mesh.triangles[t + 2];
        const cx = (mesh.restWorldX[a] + mesh.restWorldX[b] + mesh.restWorldX[c]) / 3;
        const cy = (mesh.restWorldY[a] + mesh.restWorldY[b] + mesh.restWorldY[c]) / 3;
        if (cx < 135 || cy < 110) continue;
        const restArea = Math.abs(
          (mesh.restWorldX[b] - mesh.restWorldX[a]) * (mesh.restWorldY[c] - mesh.restWorldY[a]) -
            (mesh.restWorldY[b] - mesh.restWorldY[a]) * (mesh.restWorldX[c] - mesh.restWorldX[a])
        );
        const defArea = Math.abs(
          (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sy[b] - sy[a]) * (sx[c] - sx[a])
        );
        if (restArea > 1e-4) {
          errSum += Math.abs(defArea / restArea - 1);
          count++;
        }
      }
      return count > 0 ? errSum / count : 0;
    };

    expect(avgAreaError(rigidStretch.x, rigidStretch.y)).toBeLessThan(
      avgAreaError(distortStretch.x, distortStretch.y)
    );
    expect(solvedRigid.x.length).toBe(mesh.restWorldX.length);
    expect(solvedDistort.x.length).toBe(mesh.restWorldX.length);
  });

  it('supports explicit pin rotation (head tilt), zero-jump pin placement on deformed mesh, and pin depth ordering', () => {
    const { pixels } = makePaintedBuffer(200, 200, paintCharacterSilhouette);
    const quad = createDefaultPerspectiveQuad(0, 0, 200, 200, 0);
    const mesh = buildPuppetMesh(pixels, 200, 200, quad, 'normal', 4);

    // Tilt head by +25 deg while anchoring neck & hip
    const tiltPins: PuppetPin[] = [
      { id: 'head', restX: 100, restY: 35, x: 100, y: 35, rotation: 25, depth: 2 },
      { id: 'neck', restX: 100, restY: 58, x: 100, y: 58, rotation: 0, depth: 0 },
      { id: 'hip', restX: 100, restY: 145, x: 100, y: 145, rotation: 0, depth: -1 },
    ];
    const tilted = solvePuppetDeformation(mesh, tiltPins, 'normal');

    // Top of head (100, 18) should swing rightward (+x) under positive CW rotation in y-down coords
    let topHeadV = 0;
    let bestD = Infinity;
    for (let i = 0; i < mesh.restWorldX.length; i++) {
      const d = Math.hypot(mesh.restWorldX[i] - 100, mesh.restWorldY[i] - 18);
      if (d < bestD) {
        bestD = d;
        topHeadV = i;
      }
    }
    expect(tilted.x[topHeadV] - mesh.restWorldX[topHeadV]).toBeGreaterThan(4);

    // Pin depth ordering must produce triOrder placing high-depth head triangles after low-depth hip triangles
    expect(tilted.triOrder).toBeDefined();
    const order = tilted.triOrder!;
    expect(order.length).toBe(mesh.triangles.length / 3);
    const firstTri = order[0];
    const lastTri = order[order.length - 1];
    const triY = (ti: number) => {
      const a = mesh.triangles[ti * 3];
      const b = mesh.triangles[ti * 3 + 1];
      const c = mesh.triangles[ti * 3 + 2];
      return (mesh.restWorldY[a] + mesh.restWorldY[b] + mesh.restWorldY[c]) / 3;
    };
    // Low-depth hip (y ~ 145) renders first; high-depth head (y ~ 35) renders on top (last)
    expect(triY(firstTri)).toBeGreaterThan(triY(lastTri));

    // Clicking on the already-deformed mesh maps back accurately to rest coordinates (zero jump!)
    const testX = tilted.x[topHeadV];
    const testY = tilted.y[topHeadV];
    const mapped = mapDeformedPointToPuppetRest(mesh, tilted.x, tilted.y, testX, testY);
    expect(mapped.inside).toBe(true);
    expect(mapped.restX).toBeCloseTo(mesh.restWorldX[topHeadV], 2);
    expect(mapped.restY).toBeCloseTo(mesh.restWorldY[topHeadV], 2);
  });

  it('moves unpinned floating islands rigidly with the nearest pinned limb and decouples them when pinned', () => {
    const { pixels } = makePaintedBuffer(200, 200, (x, y) => {
      // Floating hair accessory / sparkle at (45, 22) clearly separated from head (100, 35, r=20)
      if (Math.hypot(x - 45, y - 22) <= 6) return [255, 255, 200, 255];
      return paintCharacterSilhouette(x, y);
    });
    const quad = createDefaultPerspectiveQuad(0, 0, 200, 200, 0);
    const mesh = buildPuppetMesh(pixels, 200, 200, quad, 'normal', 2);
    expect(mesh.componentCount).toBe(2);

    // Move head pin right by +20px while keeping hip anchored
    const pins: PuppetPin[] = [
      { id: 'head', restX: 100, restY: 35, x: 120, y: 35, rotation: 0, depth: 0 },
      { id: 'hip', restX: 100, restY: 145, x: 100, y: 145, rotation: 0, depth: 0 },
    ];
    const solved = solvePuppetDeformation(mesh, pins, 'normal');

    // Find a vertex on the floating island near (45, 22)
    let islandV = -1;
    for (let i = 0; i < mesh.restWorldX.length; i++) {
      if (Math.hypot(mesh.restWorldX[i] - 45, mesh.restWorldY[i] - 22) < 12) {
        islandV = i;
        break;
      }
    }
    expect(islandV).toBeGreaterThanOrEqual(0);
    // Unpinned floating island follows the head rightward instead of staying stranded
    expect(solved.x[islandV] - mesh.restWorldX[islandV]).toBeGreaterThan(10);

    // Placing a pin directly on the floating island decouples it so it stays anchored at (45, 22)
    const independentPins: PuppetPin[] = [
      ...pins,
      { id: 'sparkle', restX: 45, restY: 22, x: 45, y: 22, rotation: 0, depth: 0 },
    ];
    const solvedIndep = solvePuppetDeformation(mesh, independentPins, 'normal');
    expect(Math.abs(solvedIndep.x[islandV] - mesh.restWorldX[islandV])).toBeLessThan(0.01);
    expect(Math.abs(solvedIndep.y[islandV] - mesh.restWorldY[islandV])).toBeLessThan(0.01);
  });
});

describe('Cage Transform & Mean Value Coordinates Engine', () => {
  it('satisfies partition of unity, exact linear precision, and boundary interpolation on concave polygons', () => {
    // Non-convex L-shaped polygon cage
    const concavePoly: Point2D[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 40 },
      { x: 40, y: 40 },
      { x: 40, y: 100 },
      { x: 0, y: 100 },
    ];

    const weights = new Float64Array(concavePoly.length);
    const testPoints: Point2D[] = [
      { x: 20, y: 20 },
      { x: 75, y: 20 },
      { x: 20, y: 75 },
      { x: 50, y: 0 }, // midpoint on top edge
      { x: 40, y: 40 }, // concave reflex vertex
    ];

    for (const pt of testPoints) {
      expect(isPointInPolygon(pt.x, pt.y, concavePoly)).toBe(true);
      expect(computeMeanValueWeights(pt.x, pt.y, concavePoly, weights)).toBe(true);

      let sumW = 0;
      let rx = 0;
      let ry = 0;
      for (let i = 0; i < concavePoly.length; i++) {
        sumW += weights[i];
        rx += weights[i] * concavePoly[i].x;
        ry += weights[i] * concavePoly[i].y;
      }
      expect(sumW).toBeCloseTo(1, 6);
      expect(rx).toBeCloseTo(pt.x, 5);
      expect(ry).toBeCloseTo(pt.y, 5);
    }

    // Outside point inside the concave cutout (80, 80) is correctly outside
    expect(isPointInPolygon(80, 80, concavePoly)).toBe(false);
  });

  it('auto-fits a silhouette cage containing all opaque pixels and localizes custom sub-cage warps', () => {
    const { pixels } = makePaintedBuffer(200, 200, paintCharacterSilhouette);
    const quad = createDefaultPerspectiveQuad(0, 0, 200, 200, 0);
    const autoPoints = buildAutoCagePoints(pixels, 200, 200, quad);
    expect(autoPoints.length).toBeGreaterThanOrEqual(6);

    const restPoly = autoPoints.map((p) => ({ x: p.restX, y: p.restY }));
    // Key opaque silhouette landmarks must lie strictly inside the auto-fitted cage
    expect(isPointInPolygon(100, 35, restPoly)).toBe(true); // head
    expect(isPointInPolygon(100, 155, restPoly)).toBe(true); // lower torso
    expect(isPointInPolygon(150, 150, restPoly)).toBe(true); // wrist

    // Custom sub-cage covering ONLY the top half (y: 0..80)
    const subCage = {
      points: [
        { id: 'c0', restX: 60, restY: 0, x: 60, y: 0 },
        { id: 'c1', restX: 140, restY: 0, x: 170, y: 10 }, // pull top-right corner
        { id: 'c2', restX: 140, restY: 80, x: 140, y: 80 },
        { id: 'c3', restX: 60, restY: 80, x: 60, y: 80 },
      ],
      closed: true,
      phase: 'deform' as const,
      selectedPointId: null,
      showMesh: false,
    };
    expect(isCageDeformed(subCage)).toBe(true);

    const evalRes = evaluateCageMesh(200, 200, quad, subCage, false);
    // Find vertex inside top-right of sub-cage (near 120, 20) vs outside below (near 100, 140)
    let insideMoved = false;
    let outsideDriftMax = 0;
    for (let i = 0; i < evalRes.uvX.length; i++) {
      const rx = evalRes.uvX[i] * 200;
      const ry = evalRes.uvY[i] * 200;
      const drift = Math.hypot(evalRes.deformedX[i] - rx, evalRes.deformedY[i] - ry);
      if (rx > 100 && rx < 135 && ry > 10 && ry < 40 && drift > 5) {
        insideMoved = true;
      }
      if (ry > 90) {
        outsideDriftMax = Math.max(outsideDriftMax, drift);
      }
    }
    expect(insideMoved).toBe(true);
    expect(outsideDriftMax).toBeLessThan(1e-5);
  });
});

describe('Sharpness Preservation & Anti-Ringing Lanczos-3 Triangle Rasterizer', () => {
  it('warps crisp black lineart via Puppet Warp without losing peak sharpness or producing seams', () => {
    // Crisp 4px dark vertical ink line on transparent background
    const { pixels } = makePaintedBuffer(80, 80, (x, y) =>
      x >= 38 && x <= 41 && y >= 10 && y <= 70 ? [15, 15, 20, 255] : [0, 0, 0, 0]
    );
    const quad = createDefaultPerspectiveQuad(0, 0, 80, 80, 0);
    const mesh = buildPuppetMesh(pixels, 80, 80, quad, 'normal', 4);

    // Gently tilt the top of the line by +12px while anchoring the bottom
    const pins: PuppetPin[] = [
      { id: 'top', restX: 40, restY: 14, x: 52, y: 14, rotation: 0, depth: 0 },
      { id: 'bot', restX: 40, restY: 66, x: 40, y: 66, rotation: 0, depth: 0 },
    ];
    const solved = solvePuppetDeformation(mesh, pins, 'rigid');
    const bounds = getDeformedMeshBounds(solved.x, solved.y);
    const out = rasterizeTrianglesCpuLanczos3(
      pixels,
      solved.x,
      solved.y,
      mesh.uvX,
      mesh.uvY,
      mesh.triangles,
      bounds.minX,
      bounds.minY,
      bounds.width,
      bounds.height
    );

    // Every scanline along the middle of the tilted stroke must have solid full-opacity peak
    // pixels (zero seams/holes) and crisp narrow cross-section (sharp anti-ringing Lanczos-3)
    let continuousRows = 0;
    for (let y = 20; y <= 60; y++) {
      const py = y - bounds.minY;
      if (py < 0 || py >= bounds.height) continue;
      let maxA = 0;
      let opaqueWidth = 0;
      for (let px = 0; px < bounds.width; px++) {
        const a = out[(py * bounds.width + px) * 4 + 3];
        if (a > maxA) maxA = a;
        if (a >= 128) opaqueWidth++;
      }
      if (maxA >= 250) continuousRows++;
      // Original line is 4px wide -> tilted ~12 deg should stay tight (~3..6px, not blurred wide!)
      expect(opaqueWidth).toBeGreaterThanOrEqual(3);
      expect(opaqueWidth).toBeLessThanOrEqual(7);
    }
    expect(continuousRows).toBe(41);
  });

  it('commits deformed triangles cleanly via processDeformedTrianglesTransformChunks', () => {
    const { pixels } = makePaintedBuffer(40, 40, () => [200, 40, 60, 255]);
    const quad = createDefaultPerspectiveQuad(10, 10, 40, 40, 0);
    const mesh = buildPuppetMesh(pixels, 40, 40, quad, 'coarse', 2);
    const solved = solvePuppetDeformation(
      mesh,
      [{ id: 'p1', restX: 30, restY: 30, x: 50, y: 40, rotation: 0, depth: 0 }],
      'normal'
    );

    const dest = { x: 0, y: 0, width: 100, height: 100 };
    const out = new Uint8ClampedArray(100 * 100 * 4);
    const ok = processDeformedTrianglesTransformChunks(
      pixels,
      solved.x,
      solved.y,
      mesh.uvX,
      mesh.uvY,
      mesh.triangles,
      dest,
      64,
      (chunk, cx, cy, cw, ch) => {
        for (let row = 0; row < ch; row++) {
          out.set(chunk.subarray(row * cw * 4, (row + 1) * cw * 4), ((cy + row) * 100 + cx) * 4);
        }
      }
    );
    expect(ok).toBe(true);
    // Moved center (50, 40) is solid red; original empty corner (5, 5) is transparent
    expect(out[(40 * 100 + 50) * 4]).toBeGreaterThan(190);
    expect(out[(40 * 100 + 50) * 4 + 3]).toBe(255);
    expect(out[(5 * 100 + 5) * 4 + 3]).toBe(0);
  });
});

describe('Transform Mode Transitions, Multi-Layer Baking, Flip & Reset for Puppet and Cage', () => {
  let prevDocument: unknown;

  beforeEach(() => {
    prevDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => new MockCanvas(),
    };
  });

  afterEach(() => {
    (globalThis as { document?: unknown }).document = prevDocument;
  });

  it('transitions losslessly between Free, Puppet, and Cage when undeformed, and bakes cleanly when deformed', () => {
    const base = makeSession(20, 20, 60, 60, (x, y) =>
      x >= 10 && x < 50 && y >= 10 && y < 50 ? [40, 180, 220, 255] : [0, 0, 0, 0]
    );

    // Free -> Puppet (no baking!)
    const inPuppet = switchTransformSessionMode({ ...base, x: 40, y: 30 }, 'puppet');
    expect(inPuppet.mode).toBe('puppet');
    expect(inPuppet.sourceCanvas).toBe(base.sourceCanvas);
    expect(inPuppet.puppet?.mesh).toBeDefined();
    expect(isPuppetDeformed(inPuppet.puppet)).toBe(false);

    // Unmodified Puppet -> Cage (still zero baking!)
    const inCage = switchTransformSessionMode(inPuppet, 'cage');
    expect(inCage.mode).toBe('cage');
    expect(inCage.sourceCanvas).toBe(base.sourceCanvas);
    expect(inCage.cage?.closed).toBe(true);
    expect(isCageDeformed(inCage.cage)).toBe(false);

    // Unmodified Cage -> Free recovers moved (40, 30) with zero baking!
    const backFree = switchTransformSessionMode(inCage, 'affine');
    expect(backFree.sourceCanvas).toBe(base.sourceCanvas);
    expect(backFree.x).toBe(40);
    expect(backFree.y).toBe(30);

    // Now deform Puppet and switch to Free -> must bake & expand bounds while preserving originalSourceCanvas
    const warpedPuppet: TransformSession = {
      ...inPuppet,
      puppet: {
        ...inPuppet.puppet!,
        pins: [
          { id: 'p1', restX: 60, restY: 50, x: 60, y: 50, rotation: 0, depth: 0 },
          { id: 'p2', restX: 80, restY: 70, x: 115, y: 85, rotation: 0, depth: 0 },
        ],
      },
    };
    expect(isPuppetDeformed(warpedPuppet.puppet)).toBe(true);

    const bakedFromPuppet = switchTransformSessionMode(warpedPuppet, 'affine');
    expect(bakedFromPuppet.mode).toBe('affine');
    expect(bakedFromPuppet.sourceCanvas).not.toBe(base.sourceCanvas);
    expect(bakedFromPuppet.originalSourceCanvas).toBe(base.sourceCanvas);
    expect(bakedFromPuppet.x + bakedFromPuppet.width).toBeGreaterThan(100);

    // Reset restores original unbaked sourceCanvas and original bounds (20, 20)
    const reset = resetTransformSession(bakedFromPuppet);
    expect(reset.sourceCanvas).toBe(base.sourceCanvas);
    expect(reset.x).toBe(20);
    expect(reset.y).toBe(20);
    releaseTransformSessionCanvases(reset);
  });

  it('preserves independent layers when baking a multi-layer folder Puppet Warp and supports Flip involution', () => {
    const layerA = makePaintedBuffer(50, 50, (x, y) =>
      x < 25 && y < 25 ? [255, 0, 0, 255] : [0, 0, 0, 0]
    );
    const layerB = makePaintedBuffer(50, 50, (x, y) =>
      x >= 25 && y >= 25 ? [0, 0, 255, 255] : [0, 0, 0, 0]
    );
    const preview = makePaintedBuffer(50, 50, (x, y) => {
      if (x < 25 && y < 25) return [255, 0, 0, 255];
      if (x >= 25 && y >= 25) return [0, 0, 255, 255];
      return [0, 0, 0, 0];
    });
    const quad = createDefaultPerspectiveQuad(10, 10, 50, 50, 0);
    const baseSession: TransformSession = {
      active: true,
      layerId: 'layer-a',
      layerIds: ['layer-a', 'layer-b'],
      layerSourceCanvases: new Map([
        ['layer-a', layerA.canvas],
        ['layer-b', layerB.canvas],
      ]),
      layerSourcePixels: new Map([
        ['layer-a', layerA.pixels],
        ['layer-b', layerB.pixels],
      ]),
      sourceCanvas: preview.canvas,
      sourcePixels: preview.pixels,
      bounds: { x: 10, y: 10, width: 50, height: 50 },
      x: 10,
      y: 10,
      width: 50,
      height: 50,
      rotation: 0,
      flipH: false,
      flipV: false,
      mode: 'affine',
      perspectiveQuad: quad,
      meshCols: 4,
      meshRows: 4,
      meshPoints: createDefaultMeshPoints(quad, 4, 4),
    };

    const inPuppet = switchTransformSessionMode(baseSession, 'puppet');
    const posed: TransformSession = {
      ...inPuppet,
      puppet: {
        ...inPuppet.puppet!,
        pins: [
          { id: 'a', restX: 20, restY: 20, x: 20, y: 20, rotation: 10, depth: 0 },
          { id: 'b', restX: 48, restY: 48, x: 65, y: 55, rotation: 0, depth: 0 },
        ],
      },
    };

    // Flip horizontal twice is an exact involution (pins + rotation restored)
    const flippedOnce = flipTransformSession(posed, 'horizontal');
    expect(flippedOnce.flipH).toBe(true);
    expect(flippedOnce.puppet!.pins[0].rotation).toBe(-10);
    const flippedTwice = flipTransformSession(flippedOnce, 'horizontal');
    expect(flippedTwice.flipH).toBe(false);
    expect(flippedTwice.puppet!.pins[0].rotation).toBe(10);
    expect(flippedTwice.puppet!.pins[1].x).toBeCloseTo(65, 3);

    // Bake into Cage mode -> Layer A stays pure red, Layer B stays pure blue
    const inCageBaked = switchTransformSessionMode(posed, 'cage');
    expect(inCageBaked.mode).toBe('cage');
    expect(inCageBaked.cage?.closed).toBe(true);
    const bakedA = inCageBaked.layerSourcePixels!.get('layer-a')!;
    const bakedB = inCageBaked.layerSourcePixels!.get('layer-b')!;
    let aRed = 0; let aBlue = 0; let bRed = 0; let bBlue = 0;
    for (let i = 0; i < bakedA.data.length; i += 4) {
      if (bakedA.data[i + 3] > 128) {
        if (bakedA.data[i] > 150) aRed++;
        if (bakedA.data[i + 2] > 150) aBlue++;
      }
      if (bakedB.data[i + 3] > 128) {
        if (bakedB.data[i] > 150) bRed++;
        if (bakedB.data[i + 2] > 150) bBlue++;
      }
    }
    expect(aRed).toBeGreaterThan(50);
    expect(aBlue).toBe(0);
    expect(bBlue).toBeGreaterThan(50);
    expect(bRed).toBe(0);

    // Flip Cage vertically twice is an exact involution
    const cageFlip1 = flipTransformSession(inCageBaked, 'vertical');
    const cageFlip2 = flipTransformSession(cageFlip1, 'vertical');
    expect(cageFlip2.flipV).toBe(false);
    expect(cageFlip2.cage!.points[0].y).toBeCloseTo(inCageBaked.cage!.points[0].y, 3);

    releaseTransformSessionCanvases(cageFlip2);
  });

  it('initializes clean Puppet and Cage states with createInitialPuppetState and createInitialCageState', () => {
    const { pixels } = makePaintedBuffer(64, 64, () => [100, 120, 200, 255]);
    const quad = createDefaultPerspectiveQuad(0, 0, 64, 64, 0);
    const pState = createInitialPuppetState(pixels, 64, 64, quad);
    expect(pState.pins).toEqual([]);
    expect(pState.rigidity).toBe('normal');
    expect(pState.mesh?.triangles.length).toBeGreaterThan(0);

    const cState = createInitialCageState(pixels, 64, 64, quad);
    expect(cState.closed).toBe(true);
    expect(cState.phase).toBe('deform');
    expect(cState.points.length).toBeGreaterThanOrEqual(6);
  });
});
