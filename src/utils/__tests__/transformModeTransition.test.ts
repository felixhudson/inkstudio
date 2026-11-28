import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Point2D, TransformSession } from '../../types/editor';
import {
  createDefaultMeshPoints,
  createDefaultPerspectiveQuad,
  evaluateHomography,
  evaluateMeshSurface,
  processAffineTransformChunks,
  solveUnitSquareToQuad,
} from '../transformEngine';
import {
  createMeshPointsFromPerspectiveQuad,
  decomposeMeshToAffine,
  decomposeMeshToPerspectiveQuad,
  decomposeQuadToAffine,
  flipTransformSession,
  isPerspectiveQuadSafeForMesh,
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

function makePaintedCanvas(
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
  painter: (px: number, py: number) => [number, number, number, number] = () => [220, 60, 80, 255]
): TransformSession {
  const { canvas, pixels } = makePaintedCanvas(w, h, painter);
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

function getPixel(
  buf: { data: Uint8ClampedArray; width: number; height: number },
  x: number,
  y: number
): [number, number, number, number] {
  const off = (y * buf.width + x) * 4;
  return [buf.data[off], buf.data[off + 1], buf.data[off + 2], buf.data[off + 3]];
}

describe('Transform Mode Transitions (preserving edits across Free / Perspective / Mesh)', () => {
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

  it('preserves move, scale, rotation, and flip when switching from Free (affine) to Mesh or Perspective without resampling', () => {
    const initial = makeSession(20, 30, 40, 20);
    const movedAndEdited: TransformSession = {
      ...initial,
      x: 120,
      y: 90,
      width: 80,
      height: 40,
      rotation: 30,
      flipH: true,
      flipV: false,
    };

    // Switch affine -> mesh
    const inMesh = switchTransformSessionMode(movedAndEdited, 'mesh');
    expect(inMesh.mode).toBe('mesh');
    // Zero resampling: sourceCanvas stays identical
    expect(inMesh.sourceCanvas).toBe(initial.sourceCanvas);
    expect(inMesh.originalSourceCanvas).toBeUndefined();

    // Verify mesh corners match exact rotated + flipped + scaled + moved corners
    const expectedQuad = createDefaultPerspectiveQuad(120, 90, 80, 40, 30, true, false);
    const mesh = inMesh.meshPoints!;
    expect(mesh[0][0].x).toBeCloseTo(expectedQuad[0].x, 5);
    expect(mesh[0][0].y).toBeCloseTo(expectedQuad[0].y, 5);
    expect(mesh[0][3].x).toBeCloseTo(expectedQuad[1].x, 5);
    expect(mesh[0][3].y).toBeCloseTo(expectedQuad[1].y, 5);
    expect(mesh[3][3].x).toBeCloseTo(expectedQuad[2].x, 5);
    expect(mesh[3][3].y).toBeCloseTo(expectedQuad[2].y, 5);
    expect(mesh[3][0].x).toBeCloseTo(expectedQuad[3].x, 5);
    expect(mesh[3][0].y).toBeCloseTo(expectedQuad[3].y, 5);

    // Center of mesh must stay at exact affine center (120 + 40, 90 + 20) = (160, 110)
    const center = evaluateMeshSurface(mesh, 0.5, 0.5);
    expect(center.x).toBeCloseTo(160, 5);
    expect(center.y).toBeCloseTo(110, 5);

    // Switch affine -> perspective directly
    const inPersp = switchTransformSessionMode(movedAndEdited, 'perspective');
    expect(inPersp.mode).toBe('perspective');
    expect(inPersp.sourceCanvas).toBe(initial.sourceCanvas);
    for (let i = 0; i < 4; i++) {
      expect(inPersp.perspectiveQuad![i].x).toBeCloseTo(expectedQuad[i].x, 5);
      expect(inPersp.perspectiveQuad![i].y).toBeCloseTo(expectedQuad[i].y, 5);
    }

    // Switching back from unmodified mesh or perspective to affine recovers exact params with zero baking
    const backFromMesh = switchTransformSessionMode(inMesh, 'affine');
    expect(backFromMesh.sourceCanvas).toBe(initial.sourceCanvas);
    expect(backFromMesh.x).toBe(120);
    expect(backFromMesh.y).toBe(90);
    expect(backFromMesh.width).toBe(80);
    expect(backFromMesh.height).toBe(40);
    expect(backFromMesh.rotation).toBe(30);
    expect(backFromMesh.flipH).toBe(true);
    expect(backFromMesh.flipV).toBe(false);

    const backFromPersp = switchTransformSessionMode(inPersp, 'affine');
    expect(backFromPersp.sourceCanvas).toBe(initial.sourceCanvas);
    expect(backFromPersp.x).toBe(120);
    expect(backFromPersp.y).toBe(90);
    expect(backFromPersp.width).toBe(80);
    expect(backFromPersp.height).toBe(40);
    expect(backFromPersp.rotation).toBe(30);
    expect(backFromPersp.flipH).toBe(true);
    expect(backFromPersp.flipV).toBe(false);
  });

  it('preserves perspective keystone corners when switching from Perspective to Mesh via exact homography grid', () => {
    const base = makeSession(50, 50, 100, 100);
    const inPersp = switchTransformSessionMode(base, 'perspective');

    // Drag top corners inward to form a trapezoid (keystone)
    const trapezoid: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 70, y: 50 },
      { x: 130, y: 50 },
      { x: 150, y: 150 },
      { x: 50, y: 150 },
    ];
    expect(isPerspectiveQuadSafeForMesh(trapezoid)).toBe(true);

    const editedPersp: TransformSession = {
      ...inPersp,
      perspectiveQuad: trapezoid,
    };

    const inMesh = switchTransformSessionMode(editedPersp, 'mesh');
    expect(inMesh.mode).toBe('mesh');
    expect(inMesh.sourceCanvas).toBe(base.sourceCanvas);

    // Every mesh control point must lie on the exact projective homography of the trapezoid
    const H = solveUnitSquareToQuad(trapezoid[0], trapezoid[1], trapezoid[2], trapezoid[3]);
    const mesh = inMesh.meshPoints!;
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const expected = evaluateHomography(H, c / 3, r / 3);
        expect(mesh[r][c].x).toBeCloseTo(expected.x, 5);
        expect(mesh[r][c].y).toBeCloseTo(expected.y, 5);
      }
    }

    // Switching straight back from unmodified perspective-derived mesh -> perspective recovers exact quad with zero baking
    const backToPersp = switchTransformSessionMode(inMesh, 'perspective');
    expect(backToPersp.sourceCanvas).toBe(base.sourceCanvas);
    for (let i = 0; i < 4; i++) {
      expect(backToPersp.perspectiveQuad![i].x).toBeCloseTo(trapezoid[i].x, 5);
      expect(backToPersp.perspectiveQuad![i].y).toBeCloseTo(trapezoid[i].y, 5);
    }
  });

  it('bakes perspective warp when switching from distorted Perspective to Free (affine) and allows continuing with move/scale', () => {
    // Paint left half red, right half blue
    const base = makeSession(20, 20, 40, 40, (x) => (x < 20 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    const inPersp = switchTransformSessionMode(base, 'perspective');

    // Drag top-right corner right by +30px and down by +10px (non-rectangular)
    const warpedQuad: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 20, y: 20 },
      { x: 90, y: 30 },
      { x: 60, y: 60 },
      { x: 20, y: 60 },
    ];
    const editedPersp: TransformSession = {
      ...inPersp,
      perspectiveQuad: warpedQuad,
    };

    const inAffine = switchTransformSessionMode(editedPersp, 'affine');
    expect(inAffine.mode).toBe('affine');
    // Must bake into a new sourceCanvas while preserving originalSourceCanvas for Reset
    expect(inAffine.sourceCanvas).not.toBe(base.sourceCanvas);
    expect(inAffine.originalSourceCanvas).toBe(base.sourceCanvas);
    expect(inAffine.rotation).toBe(0);
    expect(inAffine.flipH).toBe(false);
    expect(inAffine.flipV).toBe(false);

    // Baked bounds should expand horizontally to cover the extended top-right corner (~x=20..90)
    expect(inAffine.x).toBeGreaterThanOrEqual(19);
    expect(inAffine.x).toBeLessThanOrEqual(21);
    expect(inAffine.x + inAffine.width).toBeGreaterThanOrEqual(85);
    expect(inAffine.sourcePixels!.width).toBe(inAffine.width);
    expect(inAffine.sourcePixels!.height).toBe(inAffine.height);

    // Verify blue pixels actually exist in the extended right wing of the baked image
    let blueRightWingPixels = 0;
    const buf = inAffine.sourcePixels!;
    for (let y = 0; y < buf.height; y++) {
      for (let x = Math.floor(buf.width * 0.75); x < buf.width; x++) {
        const [, , b, a] = getPixel(buf, x, y);
        if (a > 128 && b > 200) blueRightWingPixels++;
      }
    }
    expect(blueRightWingPixels).toBeGreaterThan(20);

    // Continue transforming in affine (move by +50, +40) and verify pixels move cleanly
    const movedAfterBake: TransformSession = {
      ...inAffine,
      x: inAffine.x + 50,
      y: inAffine.y + 40,
    };
    const out = new Uint8ClampedArray(200 * 200 * 4);
    processAffineTransformChunks(
      movedAfterBake.sourcePixels!,
      {
        x: movedAfterBake.x,
        y: movedAfterBake.y,
        width: movedAfterBake.width,
        height: movedAfterBake.height,
        rotation: 0,
        flipH: false,
        flipV: false,
      },
      { x: 0, y: 0, width: 200, height: 200 },
      128,
      (chunk, cx, cy, cw, ch) => {
        for (let row = 0; row < ch; row++) {
          out.set(chunk.subarray(row * cw * 4, (row + 1) * cw * 4), ((cy + row) * 200 + cx) * 4);
        }
      }
    );
    // Original position (25, 35) is now empty; moved position (75, 75) has red pixels
    expect(out[(35 * 200 + 25) * 4 + 3]).toBe(0);
    expect(out[(75 * 200 + 75) * 4]).toBeGreaterThan(200);
    expect(out[(75 * 200 + 75) * 4 + 3]).toBe(255);
  });

  it('bakes warped Mesh when switching to Free (affine) or Perspective, and supports chained multi-mode transforms + Reset', () => {
    const base = makeSession(10, 10, 40, 40, () => [30, 200, 110, 255]);

    // Step 1: Move in Free mode (+30, +20) -> box is now at (40, 30, 40, 40)
    const moved: TransformSession = { ...base, x: 40, y: 30 };

    // Step 2: Switch to Mesh mode -> mesh is placed at (40..80, 30..70)
    const inMesh = switchTransformSessionMode(moved, 'mesh');
    expect(inMesh.meshPoints![0][0]).toEqual({ x: 40, y: 30 });
    expect(inMesh.meshPoints![3][3]).toEqual({ x: 80, y: 70 });

    // Step 3: Warp an interior control point + bottom-right corner outward
    const warpedMesh = inMesh.meshPoints!.map((row) => row.map((p) => ({ ...p })));
    warpedMesh[1][2] = { x: warpedMesh[1][2].x + 25, y: warpedMesh[1][2].y - 10 };
    warpedMesh[3][3] = { x: 110, y: 90 };
    const editedMesh: TransformSession = { ...inMesh, meshPoints: warpedMesh };

    // Step 4: Switch Mesh -> Free (affine) -> bakes warped mesh into sourceCanvas
    const backAffine = switchTransformSessionMode(editedMesh, 'affine');
    expect(backAffine.mode).toBe('affine');
    expect(backAffine.sourceCanvas).not.toBe(base.sourceCanvas);
    expect(backAffine.originalSourceCanvas).toBe(base.sourceCanvas);
    // Baked bounding box must encompass the pulled-out corner near (110, 90)
    expect(backAffine.x + backAffine.width).toBeGreaterThanOrEqual(105);
    expect(backAffine.y + backAffine.height).toBeGreaterThanOrEqual(85);

    // Step 5: Move again in Free mode (+15, +10), then switch to Perspective -> preserves baked warp + new move!
    const movedAgain: TransformSession = {
      ...backAffine,
      x: backAffine.x + 15,
      y: backAffine.y + 10,
    };
    const inPersp = switchTransformSessionMode(movedAgain, 'perspective');
    expect(inPersp.mode).toBe('perspective');
    expect(inPersp.sourceCanvas).toBe(backAffine.sourceCanvas); // No second bake needed for affine -> perspective
    expect(inPersp.perspectiveQuad![0].x).toBe(movedAgain.x);
    expect(inPersp.perspectiveQuad![0].y).toBe(movedAgain.y);

    // Step 6: Reset restores completely unbaked original sourceCanvas & original bounds!
    const reset = resetTransformSession(inPersp);
    expect(reset.sourceCanvas).toBe(base.sourceCanvas);
    expect(reset.sourcePixels).toBe(base.sourcePixels);
    expect(reset.originalSourceCanvas).toBeUndefined();
    expect(reset.x).toBe(10);
    expect(reset.y).toBe(10);
    expect(reset.width).toBe(40);
    expect(reset.height).toBe(40);
    expect(reset.retiredCanvases).toContain(backAffine.sourceCanvas);

    // Releasing canvases releases original and retired canvases without throwing
    releaseTransformSessionCanvases(reset);
    expect((base.sourceCanvas as unknown as MockCanvas).released).toBe(true);
    expect((backAffine.sourceCanvas as unknown as MockCanvas).released).toBe(true);
  });

  it('preserves each individual layer independently when baking a multi-layer / folder transform', () => {
    const layerA = makePaintedCanvas(40, 40, (x, y) =>
      x < 20 && y < 20 ? [255, 0, 0, 255] : [0, 0, 0, 0]
    );
    const layerB = makePaintedCanvas(40, 40, (x, y) =>
      x >= 20 && y >= 20 ? [0, 0, 255, 255] : [0, 0, 0, 0]
    );
    const preview = makePaintedCanvas(40, 40, (x, y) => {
      if (x < 20 && y < 20) return [255, 0, 0, 255];
      if (x >= 20 && y >= 20) return [0, 0, 255, 255];
      return [0, 0, 0, 0];
    });

    const quad = createDefaultPerspectiveQuad(20, 20, 40, 40, 0);
    const session: TransformSession = {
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
      bounds: { x: 20, y: 20, width: 40, height: 40 },
      x: 20,
      y: 20,
      width: 40,
      height: 40,
      rotation: 0,
      flipH: false,
      flipV: false,
      mode: 'affine',
      perspectiveQuad: quad,
      meshCols: 4,
      meshRows: 4,
      meshPoints: createDefaultMeshPoints(quad, 4, 4),
    };

    // Move folder by (+20, +10), switch to mesh, pull bottom-right corner outward, then switch back to affine
    const inMesh = switchTransformSessionMode({ ...session, x: 40, y: 30 }, 'mesh');
    const warped = inMesh.meshPoints!.map((row) => row.map((p) => ({ ...p })));
    warped[3][3] = { x: 100, y: 90 };
    const bakedAffine = switchTransformSessionMode({ ...inMesh, meshPoints: warped }, 'affine');

    expect(bakedAffine.mode).toBe('affine');
    expect(bakedAffine.layerSourceCanvases?.size).toBe(2);
    expect(bakedAffine.originalLayerSourceCanvases?.get('layer-a')).toBe(layerA.canvas);
    expect(bakedAffine.originalLayerSourceCanvases?.get('layer-b')).toBe(layerB.canvas);

    const bakedA = bakedAffine.layerSourcePixels!.get('layer-a')!;
    const bakedB = bakedAffine.layerSourcePixels!.get('layer-b')!;
    // Both baked layer buffers share identical aligned dimensions
    expect(bakedA.width).toBe(bakedAffine.width);
    expect(bakedA.height).toBe(bakedAffine.height);
    expect(bakedB.width).toBe(bakedAffine.width);
    expect(bakedB.height).toBe(bakedAffine.height);

    // Layer A must still contain ONLY red (zero blue); Layer B must contain ONLY blue (zero red)
    let aRed = 0, aBlue = 0, bRed = 0, bBlue = 0;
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
  });

  it('supports Flip Horizontal and Flip Vertical in affine, perspective, and mesh modes', () => {
    const base = makeSession(10, 20, 100, 60);

    // Perspective flip mirrors quad symmetrically around center
    const inPersp = switchTransformSessionMode(base, 'perspective');
    const flippedPerspH = flipTransformSession(inPersp, 'horizontal');
    expect(flippedPerspH.flipH).toBe(true);
    expect(flippedPerspH.perspectiveQuad![0]).toEqual({ x: 110, y: 20 });
    expect(flippedPerspH.perspectiveQuad![1]).toEqual({ x: 10, y: 20 });
    expect(flippedPerspH.perspectiveQuad![2]).toEqual({ x: 10, y: 80 });
    expect(flippedPerspH.perspectiveQuad![3]).toEqual({ x: 110, y: 80 });

    // Switching flipped perspective back to affine recovers flipH = true with zero baking!
    const affineFromFlippedPersp = switchTransformSessionMode(flippedPerspH, 'affine');
    expect(affineFromFlippedPersp.sourceCanvas).toBe(base.sourceCanvas);
    expect(affineFromFlippedPersp.flipH).toBe(true);
    expect(affineFromFlippedPersp.flipV).toBe(false);
    expect(affineFromFlippedPersp.rotation).toBe(0);

    // Mesh flip mirrors all control points around mesh center and is an exact involution
    const inMesh = switchTransformSessionMode(base, 'mesh');
    const flippedMeshV = flipTransformSession(inMesh, 'vertical');
    expect(flippedMeshV.flipV).toBe(true);
    expect(flippedMeshV.meshPoints![0][0].y).toBeCloseTo(80, 5);
    expect(flippedMeshV.meshPoints![3][0].y).toBeCloseTo(20, 5);

    const unflippedMeshV = flipTransformSession(flippedMeshV, 'vertical');
    expect(unflippedMeshV.flipV).toBe(false);
    expect(unflippedMeshV.meshPoints![0][0].y).toBeCloseTo(20, 5);
    expect(unflippedMeshV.meshPoints![3][0].y).toBeCloseTo(80, 5);
  });

  it('decomposes unwarped quads/meshes accurately and rejects distorted or skewed geometry', () => {
    const rotated = createDefaultPerspectiveQuad(40, 50, 120, 60, 45, false, true);
    const dec = decomposeQuadToAffine(rotated, false, true);
    expect(dec).not.toBeNull();
    expect(dec!.x).toBe(40);
    expect(dec!.y).toBe(50);
    expect(dec!.width).toBe(120);
    expect(dec!.height).toBe(60);
    expect(dec!.rotation).toBe(45);
    expect(dec!.flipH).toBe(false);
    expect(dec!.flipV).toBe(true);

    // 1px corner nudge must reject affine decomposition so perspective change is baked
    const nudged: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 101, y: 100 },
      { x: 0, y: 100 },
    ];
    expect(decomposeQuadToAffine(nudged)).toBeNull();

    // Skewed parallelogram must reject affine decomposition
    const skewed: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 110, y: 100 },
      { x: 10, y: 100 },
    ];
    expect(decomposeQuadToAffine(skewed)).toBeNull();

    // Unmodified mesh decomposes cleanly; nudging a single interior point rejects both affine and perspective decomposition
    const mesh = createMeshPointsFromPerspectiveQuad(rotated, 4, 4);
    expect(decomposeMeshToAffine(mesh, false, true)).not.toBeNull();
    expect(decomposeMeshToPerspectiveQuad(mesh)).not.toBeNull();

    mesh[1][1].x += 1;
    expect(decomposeMeshToAffine(mesh, false, true)).toBeNull();
    expect(decomposeMeshToPerspectiveQuad(mesh)).toBeNull();
  });
});
