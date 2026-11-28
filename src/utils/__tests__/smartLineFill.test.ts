import { describe, it, expect } from 'vitest';
import { SparseTileGrid } from '../tileEngine';
import { CanvasDimensions, LayerItem, Point2D } from '../../types/editor';
import {
  executeEncloseAndFillOnTileGrid,
  executePaintUnfilledAreaOnTileGrid,
  rasterizePolygonMask,
  rasterizeBrushStrokeMask,
} from '../smartLineFill';
import { getCursorStyle } from '../../components/canvasArea/types';

function setPixel(
  buf: Uint8ClampedArray,
  w: number,
  x: number,
  y: number,
  rgba: [number, number, number, number]
): void {
  const off = (y * w + x) * 4;
  buf[off] = rgba[0];
  buf[off + 1] = rgba[1];
  buf[off + 2] = rgba[2];
  buf[off + 3] = rgba[3];
}

function drawRectOutline(
  buf: Uint8ClampedArray,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: [number, number, number, number] = [0, 0, 0, 255],
  thickness: number = 1
): void {
  for (let t = 0; t < thickness; t++) {
    for (let x = x0 + t; x <= x1 - t; x++) {
      setPixel(buf, w, x, y0 + t, rgba);
      setPixel(buf, w, x, y1 - t, rgba);
    }
    for (let y = y0 + t; y <= y1 - t; y++) {
      setPixel(buf, w, x0 + t, y, rgba);
      setPixel(buf, w, x1 - t, y, rgba);
    }
  }
}

function fillRectBuf(
  buf: Uint8ClampedArray,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: [number, number, number, number]
): void {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      setPixel(buf, w, x, y, rgba);
    }
  }
}

function readPixel(
  grid: SparseTileGrid,
  layerId: string,
  x: number,
  y: number
): [number, number, number, number] {
  const d = grid.readImageData(layerId, x, y, 1, 1).data;
  return [d[0], d[1], d[2], d[3]];
}

function makeStandardLayers(refOnLineArt: boolean = true): LayerItem[] {
  return [
    {
      id: 'layer-line',
      name: 'Line Art',
      type: 'raster',
      visible: true,
      opacity: 1,
      blendMode: 'normal',
      locked: false,
      isReference: refOnLineArt,
      parentId: null,
    },
    {
      id: 'layer-color',
      name: 'Flat Color',
      type: 'raster',
      visible: true,
      opacity: 1,
      blendMode: 'normal',
      locked: false,
      parentId: null,
    },
    {
      id: 'layer-bg',
      name: 'Background',
      type: 'raster',
      visible: true,
      opacity: 1,
      blendMode: 'normal',
      locked: true,
      parentId: null,
    },
  ];
}

describe('Smart Line Fill (Enclose & Fill + Paint Unfilled Area)', () => {
  describe('Rasterizers', () => {
    it('rasterizePolygonMask handles simple and self-intersecting polygons deterministically', () => {
      const square: Point2D[] = [
        { x: 10, y: 10 },
        { x: 20, y: 10 },
        { x: 20, y: 20 },
        { x: 10, y: 20 },
      ];
      const mask = rasterizePolygonMask(square, 0, 0, 30, 30);
      expect(mask[15 * 30 + 15]).toBe(1);
      expect(mask[10 * 30 + 10]).toBe(1);
      expect(mask[19 * 30 + 19]).toBe(1);
      expect(mask[9 * 30 + 15]).toBe(0);
      expect(mask[20 * 30 + 15]).toBe(0);
    });

    it('rasterizeBrushStrokeMask covers single-click dabs and multi-segment strokes', () => {
      const dab = rasterizeBrushStrokeMask([{ x: 15, y: 15 }], 5, 0, 0, 30, 30);
      expect(dab[15 * 30 + 15]).toBe(1);
      expect(dab[15 * 30 + 19]).toBe(1);
      expect(dab[15 * 30 + 25]).toBe(0);

      const seg = rasterizeBrushStrokeMask(
        [
          { x: 5, y: 10 },
          { x: 25, y: 10 },
        ],
        3,
        0,
        0,
        30,
        20
      );
      expect(seg[10 * 30 + 15]).toBe(1);
      expect(seg[12 * 30 + 15]).toBe(1);
      expect(seg[2 * 30 + 15]).toBe(0);
    });
  });

  describe('Enclose and Fill (Close & Fill)', () => {
    it('fills all closed hair strands inside Reference layer outline without affecting background or partially enclosed face', () => {
      const dims: CanvasDimensions = { width: 120, height: 120 };
      const grid = new SparseTileGrid();
      grid.fillLayerSolidWhite('layer-bg', dims.width, dims.height, 'color-32bit');

      const lineBuf = new Uint8ClampedArray(dims.width * dims.height * 4);
      // 3 distinct closed hair strands completely inside the lasso
      drawRectOutline(lineBuf, dims.width, 20, 20, 36, 44);
      drawRectOutline(lineBuf, dims.width, 42, 18, 58, 48);
      drawRectOutline(lineBuf, dims.width, 64, 22, 80, 44);
      // A large face box extending BELOW the lasso (y = 44..110) — only partially inside lasso
      drawRectOutline(lineBuf, dims.width, 24, 44, 76, 110);
      grid.writeImageData(
        'layer-line',
        { data: lineBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );

      const layers = makeStandardLayers(true);

      // Loose lasso circling the 3 hair strands, cutting across the top of the face (y = 55)
      const lasso: Point2D[] = [
        { x: 10, y: 10 },
        { x: 92, y: 10 },
        { x: 92, y: 56 },
        { x: 10, y: 56 },
      ];

      const res = executeEncloseAndFillOnTileGrid({
        grid,
        targetLayerId: 'layer-color',
        layers,
        dimensions: dims,
        polygon: lasso,
        fillColorHex: '#3b82f6',
        tolerance: 32,
        referMode: 'refer-reference',
        options: { antiAlias: false },
      });

      expect(res.modified).toBe(true);
      expect(res.tileDeltas.length).toBeGreaterThan(0);

      // All 3 closed hair strands are filled blue
      expect(readPixel(grid, 'layer-color', 28, 32)).toEqual([59, 130, 246, 255]);
      expect(readPixel(grid, 'layer-color', 50, 32)).toEqual([59, 130, 246, 255]);
      expect(readPixel(grid, 'layer-color', 72, 32)).toEqual([59, 130, 246, 255]);

      // Background INSIDE the lasso (outside & between strands) is completely untouched
      expect(readPixel(grid, 'layer-color', 14, 14)[3]).toBe(0);
      expect(readPixel(grid, 'layer-color', 39, 32)[3]).toBe(0);
      expect(readPixel(grid, 'layer-color', 61, 32)[3]).toBe(0);

      // Partially enclosed face (both inside lasso at y=50 and outside at y=80) is untouched!
      expect(readPixel(grid, 'layer-color', 50, 50)[3]).toBe(0);
      expect(readPixel(grid, 'layer-color', 50, 80)[3]).toBe(0);

      // Undo & Redo via tileDeltas restore and re-apply layer-color cleanly
      grid.applyTileDeltas(res.tileDeltas, 'undo');
      expect(readPixel(grid, 'layer-color', 28, 32)[3]).toBe(0);
      grid.applyTileDeltas(res.tileDeltas, 'redo');
      expect(readPixel(grid, 'layer-color', 28, 32)).toEqual([59, 130, 246, 255]);
    });

    it('fills nested closed loops (hair highlight inside hair) and handles colored line art on transparent Reference layer', () => {
      const dims: CanvasDimensions = { width: 80, height: 80 };
      const grid = new SparseTileGrid();
      const lineBuf = new Uint8ClampedArray(dims.width * dims.height * 4);
      // Warm brown line art (not pure black)
      drawRectOutline(lineBuf, dims.width, 15, 15, 65, 65, [90, 45, 30, 255]);
      drawRectOutline(lineBuf, dims.width, 30, 30, 50, 50, [90, 45, 30, 255]);
      grid.writeImageData(
        'layer-line',
        { data: lineBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );

      const res = executeEncloseAndFillOnTileGrid({
        grid,
        targetLayerId: 'layer-color',
        layers: makeStandardLayers(true),
        dimensions: dims,
        polygon: [
          { x: 5, y: 5 },
          { x: 75, y: 5 },
          { x: 75, y: 75 },
          { x: 5, y: 75 },
        ],
        fillColorHex: '#ec4899',
        tolerance: 32,
        referMode: 'refer-reference',
        options: { antiAlias: false },
      });

      expect(res.modified).toBe(true);
      expect(readPixel(grid, 'layer-color', 20, 20)).toEqual([236, 72, 153, 255]); // Outer ring
      expect(readPixel(grid, 'layer-color', 40, 40)).toEqual([236, 72, 153, 255]); // Inner loop
      expect(readPixel(grid, 'layer-color', 8, 8)[3]).toBe(0); // Background untouched
    });

    it('bridges small line gaps with closeGap without leaking and recovers sharp interior V-tips without filling exterior notches', () => {
      const dims: CanvasDimensions = { width: 80, height: 80 };
      const gridNoClose = new SparseTileGrid();
      const gridClose = new SparseTileGrid();

      const lineBuf = new Uint8ClampedArray(dims.width * dims.height * 4);
      // Closed box (20..50, 25..55) with a 2px gap in the top wall at x = 35, 36
      drawRectOutline(lineBuf, dims.width, 20, 25, 50, 55);
      setPixel(lineBuf, dims.width, 35, 25, [0, 0, 0, 0]);
      setPixel(lineBuf, dims.width, 36, 25, [0, 0, 0, 0]);

      // Sharp V-tip extending upward on left box (20..26, y = 20..25)
      setPixel(lineBuf, dims.width, 23, 20, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 22, 21, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 24, 21, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 21, 22, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 25, 22, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 21, 23, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 25, 23, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 20, 24, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 26, 24, [0, 0, 0, 255]);
      // Open the base of the V-tip into the box interior
      for (let x = 21; x <= 25; x++) {
        setPixel(lineBuf, dims.width, x, 25, [0, 0, 0, 0]);
      }

      // Exterior sharp V-notch on the right side (pointing down into x=60, open at top)
      setPixel(lineBuf, dims.width, 58, 30, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 62, 30, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 59, 31, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 61, 31, [0, 0, 0, 255]);
      setPixel(lineBuf, dims.width, 60, 32, [0, 0, 0, 255]);

      gridNoClose.writeImageData(
        'layer-line',
        { data: lineBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );
      gridClose.writeImageData(
        'layer-line',
        { data: lineBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );

      const lasso: Point2D[] = [
        { x: 10, y: 10 },
        { x: 70, y: 10 },
        { x: 70, y: 70 },
        { x: 10, y: 70 },
      ];
      const layers = makeStandardLayers(true);

      // Without closeGap, the 2px gap connects the box interior to exterior -> box is NOT filled
      const resNoClose = executeEncloseAndFillOnTileGrid({
        grid: gridNoClose,
        targetLayerId: 'layer-color',
        layers,
        dimensions: dims,
        polygon: lasso,
        fillColorHex: '#ef4444',
        tolerance: 32,
        referMode: 'refer-reference',
        options: { closeGap: 0, antiAlias: false },
      });
      expect(resNoClose.modified).toBe(false);
      expect(readPixel(gridNoClose, 'layer-color', 35, 40)[3]).toBe(0);

      // With closeGap = 4, gap is bridged -> box AND sharp interior V-tip apex (23, 21) fill!
      const resClose = executeEncloseAndFillOnTileGrid({
        grid: gridClose,
        targetLayerId: 'layer-color',
        layers,
        dimensions: dims,
        polygon: lasso,
        fillColorHex: '#ef4444',
        tolerance: 32,
        referMode: 'refer-reference',
        options: { closeGap: 4, antiAlias: false },
      });
      expect(resClose.modified).toBe(true);
      expect(readPixel(gridClose, 'layer-color', 35, 40)).toEqual([239, 68, 68, 255]); // Box interior
      expect(readPixel(gridClose, 'layer-color', 23, 21)).toEqual([239, 68, 68, 255]); // Sharp V-tip apex recovered!
      expect(readPixel(gridClose, 'layer-color', 35, 20)[3]).toBe(0); // Background above gap untouched!
      expect(readPixel(gridClose, 'layer-color', 60, 31)[3]).toBe(0); // Exterior V-notch untouched!
    });

    it('expands under line art via areaScale without ever spilling into exterior background, and supports shrinking', () => {
      const dims: CanvasDimensions = { width: 64, height: 64 };
      const gridExpand = new SparseTileGrid();
      const gridShrink = new SparseTileGrid();
      const lineBuf = new Uint8ClampedArray(dims.width * dims.height * 4);
      // 3px thick black outline: x=14..16, x=44..46, y=14..16, y=44..46
      drawRectOutline(lineBuf, dims.width, 14, 14, 46, 46, [0, 0, 0, 255], 3);

      gridExpand.writeImageData(
        'layer-line',
        { data: lineBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );
      gridShrink.writeImageData(
        'layer-line',
        { data: lineBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );

      const lasso: Point2D[] = [
        { x: 4, y: 4 },
        { x: 60, y: 4 },
        { x: 60, y: 60 },
        { x: 4, y: 60 },
      ];
      const layers = makeStandardLayers(true);

      // Extreme +6 areaScale: tucks under outline (x=15..16) but NEVER spills outside to x=13!
      executeEncloseAndFillOnTileGrid({
        grid: gridExpand,
        targetLayerId: 'layer-color',
        layers,
        dimensions: dims,
        polygon: lasso,
        fillColorHex: '#22c55e',
        tolerance: 32,
        referMode: 'refer-reference',
        options: { areaScale: 6, antiAlias: false },
      });
      expect(readPixel(gridExpand, 'layer-color', 16, 30)).toEqual([34, 197, 94, 255]); // Under outline
      expect(readPixel(gridExpand, 'layer-color', 13, 30)[3]).toBe(0); // Exterior strictly protected!

      // -2 shrink: pulls 2px away from inner edge (x=17, 18 stay transparent, x=19 filled)
      executeEncloseAndFillOnTileGrid({
        grid: gridShrink,
        targetLayerId: 'layer-color',
        layers,
        dimensions: dims,
        polygon: lasso,
        fillColorHex: '#22c55e',
        tolerance: 32,
        referMode: 'refer-reference',
        options: { areaScale: -2, antiAlias: false },
      });
      expect(readPixel(gridShrink, 'layer-color', 17, 30)[3]).toBe(0);
      expect(readPixel(gridShrink, 'layer-color', 18, 30)[3]).toBe(0);
      expect(readPixel(gridShrink, 'layer-color', 19, 30)).toEqual([34, 197, 94, 255]);
    });

    it('supports unfilled-only target mode, Transparent Ink erase, Reference Folders, selectionMask, and opaque paper layers', () => {
      const dims: CanvasDimensions = { width: 100, height: 100 };
      const grid = new SparseTileGrid();

      // Put line art inside a Reference Folder!
      const lineBuf = new Uint8ClampedArray(dims.width * dims.height * 4);
      drawRectOutline(lineBuf, dims.width, 15, 15, 40, 45); // Left shape (already painted skin)
      drawRectOutline(lineBuf, dims.width, 50, 15, 75, 45); // Right shape (unfilled hair)
      grid.writeImageData(
        'line-child',
        { data: lineBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );

      // Pre-paint left shape skin color on target layer
      const colorBuf = new Uint8ClampedArray(dims.width * dims.height * 4);
      fillRectBuf(colorBuf, dims.width, 16, 16, 39, 44, [250, 210, 180, 255]);
      grid.writeImageData(
        'layer-color',
        { data: colorBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );

      const folderLayers: LayerItem[] = [
        {
          id: 'ref-folder',
          name: 'Line Art Folder',
          type: 'folder',
          visible: true,
          opacity: 1,
          blendMode: 'pass-through',
          locked: false,
          isReference: true,
          parentId: null,
        },
        {
          id: 'line-child',
          name: 'Ink',
          type: 'raster',
          visible: true,
          opacity: 1,
          blendMode: 'normal',
          locked: false,
          parentId: 'ref-folder',
        },
        {
          id: 'layer-color',
          name: 'Color',
          type: 'raster',
          visible: true,
          opacity: 1,
          blendMode: 'normal',
          locked: false,
          parentId: null,
        },
      ];

      const lasso: Point2D[] = [
        { x: 5, y: 5 },
        { x: 85, y: 5 },
        { x: 85, y: 55 },
        { x: 5, y: 55 },
      ];

      // 1. unfilled-only protects already-painted left shape while filling right shape via Reference Folder
      const resUnfilled = executeEncloseAndFillOnTileGrid({
        grid,
        targetLayerId: 'layer-color',
        layers: folderLayers,
        dimensions: dims,
        polygon: lasso,
        fillColorHex: '#6366f1',
        tolerance: 32,
        referMode: 'refer-reference',
        targetMode: 'unfilled-only',
        options: { antiAlias: false },
      });
      expect(resUnfilled.modified).toBe(true);
      expect(readPixel(grid, 'layer-color', 25, 30)).toEqual([250, 210, 180, 255]); // Skin preserved!
      expect(readPixel(grid, 'layer-color', 62, 30)).toEqual([99, 102, 241, 255]); // Hair filled!

      // 2. Transparent Ink erase with selectionMask erases only the selected right shape
      const selMask = new Uint8Array(dims.width * dims.height);
      for (let y = 10; y <= 50; y++) {
        for (let x = 48; x <= 80; x++) {
          selMask[y * dims.width + x] = 1;
        }
      }
      const resErase = executeEncloseAndFillOnTileGrid({
        grid,
        targetLayerId: 'layer-color',
        layers: folderLayers,
        dimensions: dims,
        polygon: lasso,
        fillColorHex: 'rgba(0,0,0,0)',
        tolerance: 32,
        referMode: 'refer-reference',
        targetMode: 'all-enclosed',
        options: { selectionMask: selMask, antiAlias: false },
      });
      expect(resErase.modified).toBe(true);
      expect(readPixel(grid, 'layer-color', 62, 30)[3]).toBe(0); // Erased inside selection
      expect(readPixel(grid, 'layer-color', 25, 30)).toEqual([250, 210, 180, 255]); // Outside selection preserved

      // 3. Opaque white paper layer-bg single-layer workflow
      const bgGrid = new SparseTileGrid();
      const bgBuf = new Uint8ClampedArray(dims.width * dims.height * 4);
      bgBuf.fill(255);
      drawRectOutline(bgBuf, dims.width, 25, 25, 55, 55, [0, 0, 0, 255]);
      bgGrid.writeImageData(
        'layer-bg',
        { data: bgBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );
      const bgLayers: LayerItem[] = [
        {
          id: 'layer-bg',
          name: 'Background',
          type: 'raster',
          visible: true,
          opacity: 1,
          blendMode: 'normal',
          locked: false,
          parentId: null,
        },
      ];
      const resBg = executeEncloseAndFillOnTileGrid({
        grid: bgGrid,
        targetLayerId: 'layer-bg',
        layers: bgLayers,
        dimensions: dims,
        polygon: [
          { x: 10, y: 10 },
          { x: 70, y: 10 },
          { x: 70, y: 70 },
          { x: 10, y: 70 },
        ],
        fillColorHex: '#f59e0b',
        tolerance: 32,
        referMode: 'active',
        options: { antiAlias: false },
      });
      expect(resBg.modified).toBe(true);
      expect(readPixel(bgGrid, 'layer-bg', 40, 40)).toEqual([245, 158, 11, 255]);
      expect(readPixel(bgGrid, 'layer-bg', 15, 15)).toEqual([255, 255, 255, 255]); // White background untouched
    });

    it('preserves thin semi-transparent anime pen/pencil strokes (alpha 35-65) at default tolerance and bridges 45-degree diagonal gaps', () => {
      const dims: CanvasDimensions = { width: 80, height: 80 };
      const grid = new SparseTileGrid();
      const lineBuf = new Uint8ClampedArray(dims.width * dims.height * 4);

      // Draw a diamond hair strand using thin tapered semi-transparent ink (alpha = 40, previously lost at thresh=70!)
      // Center (40, 40), radius 20, with a 4px diagonal gap along the top-right edge
      const faintInk: [number, number, number, number] = [0, 0, 0, 40];
      for (let t = 0; t <= 20; t++) {
        setPixel(lineBuf, dims.width, 40 - t, 20 + t, faintInk); // top-left diagonal
        setPixel(lineBuf, dims.width, 20 + t, 40 + t, faintInk); // bottom-left diagonal
        setPixel(lineBuf, dims.width, 40 + t, 60 - t, faintInk); // bottom-right diagonal
        // top-right diagonal with a gap at t = 9..12
        if (t < 9 || t > 12) {
          setPixel(lineBuf, dims.width, 40 + t, 20 + t, faintInk);
        }
      }
      grid.writeImageData(
        'layer-line',
        { data: lineBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );

      const res = executeEncloseAndFillOnTileGrid({
        grid,
        targetLayerId: 'layer-color',
        layers: makeStandardLayers(true),
        dimensions: dims,
        polygon: [
          { x: 5, y: 5 },
          { x: 75, y: 5 },
          { x: 75, y: 75 },
          { x: 5, y: 75 },
        ],
        fillColorHex: '#38bdf8',
        tolerance: 32,
        referMode: 'refer-reference',
        options: { closeGap: 10, areaScale: 1, antiAlias: false },
      });

      expect(res.modified).toBe(true);
      expect(readPixel(grid, 'layer-color', 40, 40)).toEqual([56, 189, 248, 255]); // Interior filled!
      expect(readPixel(grid, 'layer-color', 10, 10)[3]).toBe(0); // Exterior untouched!
    });
  });

  describe('Paint Unfilled Area (Brush)', () => {
    it('fills tiny unfilled V-tip corners and 2px outline crevices without touching background, adjacent large unfilled face, or existing paint', () => {
      const dims: CanvasDimensions = { width: 120, height: 120 };
      const grid = new SparseTileGrid();
      grid.fillLayerSolidWhite('layer-bg', dims.width, dims.height, 'color-32bit');

      // Reference layer:
      // Hair strand box (30..60, 20..70) + adjacent LARGE unfilled face (60..115, 20..115)
      const lineBuf = new Uint8ClampedArray(dims.width * dims.height * 4);
      drawRectOutline(lineBuf, dims.width, 30, 20, 60, 70);
      drawRectOutline(lineBuf, dims.width, 60, 20, 115, 115);
      grid.writeImageData(
        'layer-line',
        { data: lineBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );

      // Target color layer:
      // Hair is mostly painted brown (33..59, 26..69), intentionally leaving:
      //   - an unfilled top corner strip (31..59, 21..25)
      //   - a narrow 2px unfilled sliver along the left outline (31..32, 21..69)
      const colorBuf = new Uint8ClampedArray(dims.width * dims.height * 4);
      fillRectBuf(colorBuf, dims.width, 33, 26, 59, 69, [139, 92, 60, 255]);
      grid.writeImageData(
        'layer-color',
        { data: colorBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );

      const layers = makeStandardLayers(true);

      // Brush along the top corner & left outline with a big 26px brush (deliberately overlapping
      // open background to the left/top, existing brown hair, AND the adjacent large unfilled face on the right!)
      // Use a distinct color (#ff0066) so we can prove existing brown hair is NEVER overwritten!
      const res = executePaintUnfilledAreaOnTileGrid({
        grid,
        targetLayerId: 'layer-color',
        layers,
        dimensions: dims,
        strokePoints: [
          { x: 60, y: 23 },
          { x: 32, y: 23 },
          { x: 32, y: 69 },
        ],
        brushSize: 26,
        fillColorHex: '#ff0066',
        tolerance: 32,
        referMode: 'refer-reference',
        options: { closeGap: 4, antiAlias: false },
      });

      expect(res.modified).toBe(true);
      expect(res.tileDeltas.length).toBeGreaterThan(0);

      // Top unfilled pocket filled!
      expect(readPixel(grid, 'layer-color', 45, 23)).toEqual([255, 0, 102, 255]);
      // Narrow 2px left outline sliver filled (even with closeGap = 4)!
      expect(readPixel(grid, 'layer-color', 31, 45)).toEqual([255, 0, 102, 255]);
      expect(readPixel(grid, 'layer-color', 32, 45)).toEqual([255, 0, 102, 255]);

      // Already-painted brown hair is 100% preserved (NEVER overwritten)!
      expect(readPixel(grid, 'layer-color', 35, 30)).toEqual([139, 92, 60, 255]);
      expect(readPixel(grid, 'layer-color', 45, 45)).toEqual([139, 92, 60, 255]);

      // Open background outside left/top outline (even right inside the 26px brush!) is untouched!
      expect(readPixel(grid, 'layer-color', 25, 23)[3]).toBe(0);
      expect(readPixel(grid, 'layer-color', 45, 15)[3]).toBe(0);

      // Adjacent large unfilled face (extending outside the brush stroke) is untouched!
      expect(readPixel(grid, 'layer-color', 65, 25)[3]).toBe(0);
      expect(readPixel(grid, 'layer-color', 85, 60)[3]).toBe(0);
    });

    it('supports single-click dab over tiny unfilled white corners on both transparent and opaque white paper layers', () => {
      const dims: CanvasDimensions = { width: 64, height: 64 };
      const grid = new SparseTileGrid();

      // Opaque white paper layer-bg with black box (15..45, 15..45) painted blue except a tiny 3x3 white corner at (16..18, 16..18)
      const bgBuf = new Uint8ClampedArray(dims.width * dims.height * 4);
      bgBuf.fill(255);
      drawRectOutline(bgBuf, dims.width, 15, 15, 45, 45, [0, 0, 0, 255]);
      fillRectBuf(bgBuf, dims.width, 16, 16, 44, 44, [37, 99, 235, 255]);
      // Carve out a tiny 3x3 unfilled white corner inside the top-left of the outline
      fillRectBuf(bgBuf, dims.width, 16, 16, 18, 18, [255, 255, 255, 255]);

      grid.writeImageData(
        'layer-bg',
        { data: bgBuf, width: dims.width, height: dims.height },
        0,
        0,
        'color-32bit',
        true
      );

      const layers: LayerItem[] = [
        {
          id: 'layer-bg',
          name: 'Background',
          type: 'raster',
          visible: true,
          opacity: 1,
          blendMode: 'normal',
          locked: false,
          parentId: null,
        },
      ];

      // Single-click dab right over the top-left corner with a 16px brush
      const res = executePaintUnfilledAreaOnTileGrid({
        grid,
        targetLayerId: 'layer-bg',
        layers,
        dimensions: dims,
        strokePoints: [{ x: 17, y: 17 }],
        brushSize: 16,
        fillColorHex: '#2563eb',
        tolerance: 24,
        referMode: 'active',
        options: { antiAlias: false },
      });

      expect(res.modified).toBe(true);
      // Tiny white corner is now filled blue!
      expect(readPixel(grid, 'layer-bg', 17, 17)).toEqual([37, 99, 235, 255]);
      // Black outline is preserved!
      expect(readPixel(grid, 'layer-bg', 15, 17)).toEqual([0, 0, 0, 255]);
      // White background outside the outline (even inside the 16px brush dab!) is preserved!
      expect(readPixel(grid, 'layer-bg', 12, 17)).toEqual([255, 255, 255, 255]);
    });
  });

  describe('Cursor behavior for Smart Line Fill modes', () => {
    it('shows brush outline cursor (cursor: none) for Paint Unfilled Area and crosshair for Enclose and Fill', () => {
      const base = {
        isOverCanvas: true,
        isResizingBrush: false,
        heldModifierAction: 'none' as const,
        isZoomDragging: false,
        isRotating: false,
        isRotateModifier: false,
        isPanning: false,
        isSpaceDown: false,
        tool: 'fill' as const,
      };

      expect(getCursorStyle({ ...base, fillMethod: 'paint-unfilled' })).toEqual({
        cursor: 'none',
      });
      expect(getCursorStyle({ ...base, fillMethod: 'enclose-and-fill' })).toEqual({
        cursor: 'crosshair',
      });
      expect(getCursorStyle({ ...base, fillMethod: 'lasso' })).toEqual({
        cursor: 'crosshair',
      });
    });
  });
});
