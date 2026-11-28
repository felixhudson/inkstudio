import React, { act, useRef } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SparseTileGrid } from '../tileEngine';
import {
  executeFloodFillOnTileGrid,
  executeLassoFillOnTileGrid,
} from '../floodFill';
import { fillSelectionInTileGrid } from '../selectionUtils';
import { createSelectionMask } from '../tonalEngine';
import { useLayerManager } from '../../hooks/useLayerManager';
import { useDrawingHistory, PushHistoryStepFn } from '../../hooks/drawing';
import { isEditableTarget } from '../../components/GlobalShortcutListener';
import { SelectionOverlay } from '../../components/SelectionOverlay';
import { NaturalPaintStrokeSession } from '../../engine/NaturalPaintRenderer';
import { commitRasterStrokeToTiles } from '../../hooks/drawing/brushStrokeSession/pointerUpRasterCommit';
import {
  buildTouchedTileSpansFromSet,
  markTouchedTilesInRect,
} from '../../hooks/drawing/brushStrokeSession/strokeHelpers';
import { createInitialStrokeSessionState } from '../../hooks/drawing/brushStrokeSession/types';
import {
  DEFAULT_IMPASTO_SETTINGS,
  DEFAULT_NATURAL_PAINT_SETTINGS,
  type BrushSettings,
  type CanvasDimensions,
  type CanvasSelection,
  type LayerItem,
  type Point,
} from '../../types/editor';

class ShimNode extends EventTarget {
  nodeType = 1;
  nodeName = 'DIV';
  tagName = 'DIV';
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  ownerDocument: any;
  parentNode: any = null;
  childNodes: any[] = [];
  style: Record<string, string> = {};
  attributes: Record<string, string> = {};
  isContentEditable = false;
  type = '';
  textContent = '';
  constructor(tag = 'DIV', doc?: any) {
    super();
    this.nodeName = tag.toUpperCase();
    this.tagName = this.nodeName;
    this.ownerDocument = doc ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = String(value);
  }
  getAttribute(name: string) {
    return this.attributes[name] ?? null;
  }
  removeAttribute(name: string) {
    delete this.attributes[name];
  }
  setAttributeNS(_ns: string | null, name: string, value: string) {
    this.attributes[name] = String(value);
  }
  removeAttributeNS(_ns: string | null, name: string) {
    delete this.attributes[name];
  }
  appendChild(c: any) {
    c.parentNode = this;
    this.childNodes.push(c);
    return c;
  }
  removeChild(c: any) {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) this.childNodes.splice(i, 1);
    c.parentNode = null;
    return c;
  }
  insertBefore(c: any, ref: any) {
    c.parentNode = this;
    const i = this.childNodes.indexOf(ref);
    if (i >= 0) this.childNodes.splice(i, 0, c);
    else this.childNodes.push(c);
    return c;
  }
  getContext() {
    return null;
  }
}

function installDomShim() {
  const doc: any = new ShimNode('#document');
  doc.nodeType = 9;
  doc.activeElement = null;
  doc.createElement = (tag: string) => new ShimNode(tag, doc);
  doc.createElementNS = (ns: string, tag: string) => {
    const n = new ShimNode(tag, doc);
    n.namespaceURI = ns;
    return n;
  };
  doc.createTextNode = (txt: string) => {
    const n: any = new ShimNode('#text', doc);
    n.nodeType = 3;
    n.nodeValue = txt;
    return n;
  };
  doc.documentElement = new ShimNode('HTML', doc);
  doc.body = new ShimNode('BODY', doc);
  const win: any = new EventTarget();
  win.document = doc;
  doc.defaultView = win;
  class HTMLIFrameElementShim extends ShimNode {}
  win.HTMLElement = ShimNode;
  win.HTMLIFrameElement = HTMLIFrameElementShim;
  win.Element = ShimNode;
  win.Node = ShimNode;
  win.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  win.cancelAnimationFrame = (id: any) => clearTimeout(id);
  win.navigator = {};
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as any).window = win;
  (globalThis as any).document = doc;
  (globalThis as any).HTMLElement = ShimNode;
  (globalThis as any).HTMLIFrameElement = HTMLIFrameElementShim;
  (globalThis as any).Element = ShimNode;
  (globalThis as any).Node = ShimNode;
  return doc;
}

const DIMS: CanvasDimensions = { width: 256, height: 256, dpi: 300 };

function makeTriangleLasso(): CanvasSelection {
  const polygon = [
    { x: 40, y: 40 },
    { x: 180, y: 40 },
    { x: 110, y: 180 },
  ];
  return {
    type: 'lasso',
    bounds: { x: 40, y: 40, width: 140, height: 140 },
    polygon,
  };
}

function paintSolidRect(
  grid: SparseTileGrid,
  layerId: string,
  x: number,
  y: number,
  w: number,
  h: number,
  rgba: [number, number, number, number]
) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  grid.writeImageData(layerId, { data, width: w, height: h }, x, y, 'color-32bit', true);
}

function readPixel(
  grid: SparseTileGrid,
  layerId: string,
  x: number,
  y: number
): [number, number, number, number] {
  const img = grid.readImageData(layerId, x, y, 1, 1);
  return [img.data[0], img.data[1], img.data[2], img.data[3]];
}

describe('Selection + Screentone, Fill Tool, LOD Invalidation, and Comprehensive Ctrl+Z Undo', () => {
  let root: Root | null = null;

  beforeEach(() => {
    installDomShim();
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
  });

  it('fillLayerSolidColor parses rgb(...) strings accurately instead of defaulting to white', () => {
    const grid = new SparseTileGrid();
    grid.fillLayerSolidColor('tone-1', 64, 64, 'rgb(0,0,0)', 'color-32bit');
    expect(readPixel(grid, 'tone-1', 10, 10)).toEqual([0, 0, 0, 255]);

    grid.fillLayerSolidColor('tone-2', 64, 64, 'rgb(120, 120, 120)', 'color-32bit');
    expect(readPixel(grid, 'tone-2', 10, 10)).toEqual([120, 120, 120, 255]);
  });

  it('createSelectionMask and fillSelectionInTileGrid clip strictly inside a lasso polygon even without 2D canvas context', () => {
    const lasso = makeTriangleLasso();
    const mask = createSelectionMask(lasso, DIMS.width, DIMS.height);
    expect(mask).not.toBeNull();
    // Centroid (110, 86) is inside triangle; corner (45, 170) is outside triangle but inside bounding box
    expect(mask![86 * DIMS.width + 110]).toBe(1);
    expect(mask![170 * DIMS.width + 45]).toBe(0);

    const grid = new SparseTileGrid();
    const res = fillSelectionInTileGrid({
      grid,
      layerId: 'layer-1',
      dimensions: DIMS,
      selection: lasso,
      colorCss: '#cc2244',
      targetFormat: 'color-32bit',
    });
    expect(res.tileDeltas.length).toBeGreaterThan(0);
    expect(readPixel(grid, 'layer-1', 110, 86)).toEqual([204, 34, 68, 255]);
    expect(readPixel(grid, 'layer-1', 45, 170)[3]).toBe(0);
  });

  it('executeFloodFillOnTileGrid respects lasso selectionMask, hidden folders, and alphaLock', () => {
    const grid = new SparseTileGrid();
    const lasso = makeTriangleLasso();
    const mask = createSelectionMask(lasso, DIMS.width, DIMS.height);

    // Put a barrier stroke inside a HIDDEN folder — refer-all must ignore it
    paintSolidRect(grid, 'hidden-child', 90, 60, 40, 60, [0, 0, 0, 255]);
    // White background layer
    grid.fillLayerSolidWhite('layer-bg', DIMS.width, DIMS.height, 'color-32bit');

    const layers: LayerItem[] = [
      { id: 'layer-1', name: 'Layer 1', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: null },
      { id: 'folder-hidden', name: 'Hidden Folder', type: 'folder', visible: false, opacity: 1, blendMode: 'pass-through', locked: false, parentId: null },
      { id: 'hidden-child', name: 'Hidden Child', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: 'folder-hidden' },
      { id: 'layer-bg', name: 'Background', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: true, parentId: null },
    ];

    const fillRes = executeFloodFillOnTileGrid({
      grid,
      targetLayerId: 'layer-1',
      layers,
      dimensions: DIMS,
      startX: 110,
      startY: 86,
      fillColorHex: '#2563eb',
      tolerance: 24,
      referMode: 'refer-all',
      options: { selectionMask: mask, antiAlias: false },
    });

    expect(fillRes.modified).toBe(true);
    expect(fillRes.tileDeltas.length).toBeGreaterThan(0);
    // Inside lasso filled (even where hidden-child was)
    expect(readPixel(grid, 'layer-1', 110, 86)).toEqual([37, 99, 235, 255]);
    // Outside lasso untouched
    expect(readPixel(grid, 'layer-1', 45, 170)[3]).toBe(0);
    expect(readPixel(grid, 'layer-1', 10, 10)[3]).toBe(0);

    // Now test alphaLocked: filling over layer-1 should recolor existing pixels without leaking into transparent ones
    const recolorRes = executeFloodFillOnTileGrid({
      grid,
      targetLayerId: 'layer-1',
      layers,
      dimensions: DIMS,
      startX: 110,
      startY: 86,
      fillColorHex: '#ef4444',
      tolerance: 24,
      referMode: 'active',
      options: { alphaLocked: true, antiAlias: false },
    });
    expect(recolorRes.modified).toBe(true);
    expect(readPixel(grid, 'layer-1', 110, 86)).toEqual([239, 68, 68, 255]);
    expect(readPixel(grid, 'layer-1', 45, 170)[3]).toBe(0);
  });

  it('executeLassoFillOnTileGrid clips strictly to active selectionMask', () => {
    const grid = new SparseTileGrid();
    const rectSel: CanvasSelection = {
      type: 'rect',
      bounds: { x: 50, y: 50, width: 60, height: 60 },
    };
    const selMask = createSelectionMask(rectSel, DIMS.width, DIMS.height);

    const res = executeLassoFillOnTileGrid({
      grid,
      targetLayerId: 'layer-1',
      dimensions: DIMS,
      polygon: [
        { x: 10, y: 10 },
        { x: 200, y: 10 },
        { x: 200, y: 200 },
        { x: 10, y: 200 },
      ],
      fillColorHex: '#10b981',
      selectionMask: selMask,
    });

    expect(res.modified).toBe(true);
    expect(readPixel(grid, 'layer-1', 80, 80)).toEqual([16, 185, 129, 255]);
    expect(readPixel(grid, 'layer-1', 20, 20)[3]).toBe(0);
  });

  it('evicts stale LOD 3 mipmap tiles when undoing back to an empty layer (prevents stale thumbnails & Navigator preview)', () => {
    const grid = new SparseTileGrid();
    const beforeSnap = grid.snapshotLayerTiles('layer-1');
    paintSolidRect(grid, 'layer-1', 20, 20, 100, 100, [20, 20, 20, 255]);
    const deltas = grid.computeDeltasFromSnapshot(beforeSnap, 'layer-1', {
      x: 0,
      y: 0,
      width: 256,
      height: 256,
    });
    expect(deltas.length).toBeGreaterThan(0);

    // Populate LOD 3 cache (as Layer Thumbnail and Navigator Preview do)
    const lod3Before = grid.getOrBuildLod3Tiles('layer-1');
    expect(lod3Before.length).toBe(1);

    // Undo back to empty layer
    grid.applyTileDeltas(deltas, 'undo');
    expect(grid.getLayerTiles('layer-1', 0).length).toBe(0);
    // LOD 3 MUST now be empty, never returning the stale pre-undo tile
    expect(grid.getOrBuildLod3Tiles('layer-1').length).toBe(0);
  });

  it('supports full Ctrl+Z / Ctrl+Y undo and redo for screentone, toggleTone with selection, layer CRUD, clear, merge, and rasterize', async () => {
    const grid = new SparseTileGrid();
    let harness!: {
      layerMgr: ReturnType<typeof useLayerManager>;
      history: ReturnType<typeof useDrawingHistory>;
    };

    const Harness: React.FC = () => {
      const pushHistoryStepRef = useRef<PushHistoryStepFn | null>(null);
      const layerMgr = useLayerManager({
        dimensions: DIMS,
        tileGrid: grid,
        pushHistoryStepRef,
      });

      const dimensionsRef = useRef(DIMS);
      const activeLayerIdRef = useRef(layerMgr.activeLayerId);
      activeLayerIdRef.current = layerMgr.activeLayerId;
      const colorModeRef = useRef<'color' | 'grayscale' | 'monochrome'>('color');
      const layersRef = useRef<LayerItem[] | undefined>(layerMgr.layers);
      layersRef.current = layerMgr.layers;
      const onApplyLayerTreeDeltaRef = useRef(layerMgr.applyLayerTreeDelta);
      onApplyLayerTreeDeltaRef.current = layerMgr.applyLayerTreeDelta;
      const onUpdateMaskThumbnailRef = useRef<((id: string) => void) | undefined>(undefined);
      const isDrawingRef = useRef(false);
      const lastStrokeEndRef = useRef(null);
      const abortActiveStrokeRef = useRef(() => {});

      const history = useDrawingHistory({
        tileGrid: grid,
        activeLayerId: layerMgr.activeLayerId,
        activeLayerLocked: Boolean(layerMgr.activeLayer?.locked),
        dimensions: DIMS,
        dimensionsRef,
        activeLayerIdRef,
        colorModeRef,
        layersRef,
        onUpdateLayerThumbnail: layerMgr.updateLayerThumbnail,
        onApplyLayerTreeDeltaRef,
        onUpdateMaskThumbnailRef,
        isDrawingRef,
        lastStrokeEndRef,
        abortActiveStrokeRef,
      });

      pushHistoryStepRef.current = history.pushHistoryStep;
      harness = { layerMgr, history };
      return null;
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(<Harness />);
    });

    act(() => {
      harness.layerMgr.resetToNewCanvas(DIMS, '#ffffff', 'color', 60);
      harness.history.resetHistory();
    });

    const initialLayer1Id = harness.layerMgr.activeLayerId;
    expect(harness.layerMgr.layers.length).toBe(2);

    // 1. Screentone with Lasso selection -> Undo removes BOTH pixels AND Screen Tone layer -> Redo restores both
    const lasso = makeTriangleLasso();
    let toneId = '';
    act(() => {
      const res = harness.layerMgr.fillScreentoneSelection(lasso, 40, 60, 45, 'circle', 'specified');
      toneId = res.id;
      harness.history.pushHistoryStep(
        'screentone',
        'Screentone (40%)',
        null,
        null,
        res.id,
        lasso.bounds,
        res.tileDeltas,
        undefined,
        undefined,
        undefined,
        false,
        res.layerTreeDelta
      );
    });
    expect(harness.layerMgr.layers.some((l) => l.id === toneId)).toBe(true);
    expect(readPixel(grid, toneId, 110, 86)[3]).toBe(255);
    expect(readPixel(grid, toneId, 45, 170)[3]).toBe(0);

    await act(async () => {
      await harness.history.jumpToHistoryIndex(harness.history.historyIndex - 1);
    });
    expect(harness.layerMgr.layers.some((l) => l.id === toneId)).toBe(false);
    expect(grid.getLayerTiles(toneId, 0).length).toBe(0);

    await act(async () => {
      await harness.history.jumpToHistoryIndex(harness.history.historyIndex + 1);
    });
    expect(harness.layerMgr.layers.some((l) => l.id === toneId)).toBe(true);
    expect(readPixel(grid, toneId, 110, 86)[3]).toBe(255);

    // 2. Delete Screentone layer -> Undo restores BOTH layer AND pixels
    act(() => {
      harness.layerMgr.deleteLayer(toneId);
    });
    expect(harness.layerMgr.layers.some((l) => l.id === toneId)).toBe(false);
    expect(grid.getLayerTiles(toneId, 0).length).toBe(0);

    await act(async () => {
      await harness.history.jumpToHistoryIndex(harness.history.historyIndex - 1);
    });
    expect(harness.layerMgr.layers.some((l) => l.id === toneId)).toBe(true);
    expect(readPixel(grid, toneId, 110, 86)[3]).toBe(255);

    // 3. toggleTone with active selection on empty Layer 1 -> fills selection AND undoes cleanly
    act(() => {
      harness.layerMgr.toggleTone(initialLayer1Id, lasso);
    });
    const layer1AfterTone = harness.layerMgr.layers.find((l) => l.id === initialLayer1Id);
    expect(layer1AfterTone?.toneEnabled).toBe(true);
    expect(layer1AfterTone?.isToneLayer).toBe(true);
    expect(readPixel(grid, initialLayer1Id, 110, 86)[3]).toBe(255);

    await act(async () => {
      await harness.history.jumpToHistoryIndex(harness.history.historyIndex - 1);
    });
    expect(harness.layerMgr.layers.find((l) => l.id === initialLayer1Id)?.toneEnabled).toBeFalsy();
    expect(grid.getLayerTiles(initialLayer1Id, 0).length).toBe(0);

    // 4. Add Layer, Clear Active Layer, Merge Down, Blend Mode, and Rasterize all undo cleanly
    let addedId = '';
    act(() => {
      const added = harness.layerMgr.addLayer('raster');
      addedId = added.id;
    });
    expect(harness.layerMgr.layers.some((l) => l.id === addedId)).toBe(true);

    act(() => {
      paintSolidRect(grid, addedId, 10, 10, 30, 30, [255, 0, 0, 255]);
      harness.layerMgr.clearActiveLayer();
    });
    expect(readPixel(grid, addedId, 20, 20)[3]).toBe(0);

    await act(async () => {
      await harness.history.jumpToHistoryIndex(harness.history.historyIndex - 1);
    });
    expect(readPixel(grid, addedId, 20, 20)).toEqual([255, 0, 0, 255]);

    // Merge Down onto layer below (toneId)
    act(() => {
      harness.layerMgr.mergeDown(addedId);
    });
    expect(harness.layerMgr.layers.some((l) => l.id === addedId)).toBe(false);
    expect(readPixel(grid, toneId, 20, 20)).toEqual([255, 0, 0, 255]);

    await act(async () => {
      await harness.history.jumpToHistoryIndex(harness.history.historyIndex - 1);
    });
    expect(harness.layerMgr.layers.some((l) => l.id === addedId)).toBe(true);
    expect(readPixel(grid, addedId, 20, 20)).toEqual([255, 0, 0, 255]);
    expect(readPixel(grid, toneId, 20, 20)[3]).toBe(0);

    // Blend Mode undo
    act(() => {
      harness.layerMgr.setBlendMode(addedId, 'multiply');
    });
    expect(harness.layerMgr.layers.find((l) => l.id === addedId)?.blendMode).toBe('multiply');
    await act(async () => {
      await harness.history.jumpToHistoryIndex(harness.history.historyIndex - 1);
    });
    expect(harness.layerMgr.layers.find((l) => l.id === addedId)?.blendMode).toBe('normal');

    // Text layer create + Rasterize -> Undo reverts type back to 'text'
    let textId = '';
    act(() => {
      const tl = harness.layerMgr.upsertTextLayer({
        text: 'Hello',
        fontFamily: 'sans-serif',
        fontSize: 24,
        color: '#000000',
        bold: false,
        italic: false,
        align: 'left',
        outline: false,
        outlineColor: '#ffffff',
        outlineWidth: 0,
        writingMode: 'horizontal-tb',
        lineSpacing: 1.25,
        x: 50,
        y: 50,
      });
      textId = tl.id;
    });
    expect(harness.layerMgr.layers.find((l) => l.id === textId)?.type).toBe('text');

    act(() => {
      harness.layerMgr.rasterizeLayer(textId);
    });
    expect(harness.layerMgr.layers.find((l) => l.id === textId)?.type).toBe('raster');

    await act(async () => {
      await harness.history.jumpToHistoryIndex(harness.history.historyIndex - 1);
    });
    expect(harness.layerMgr.layers.find((l) => l.id === textId)?.type).toBe('text');
  });

  it('isEditableTarget does not block Ctrl+Z / Ctrl+Y when a <select> dropdown has focus', () => {
    const selectEl = document.createElement('select');
    const ctrlZ = { ctrlKey: true, metaKey: false, key: 'z' } as KeyboardEvent;
    const bareB = { ctrlKey: false, metaKey: false, key: 'b' } as KeyboardEvent;
    expect(isEditableTarget(selectEl, ctrlZ)).toBe(false);
    expect(isEditableTarget(selectEl, bareB)).toBe(true);

    const textInput = document.createElement('input');
    (textInput as any).type = 'text';
    expect(isEditableTarget(textInput, ctrlZ)).toBe(true);
  });

  it('executeLassoFillOnTileGrid supports translucent opacity, partial transparent erase, and undo', () => {
    const grid = new SparseTileGrid();
    const quad = [
      { x: 20, y: 20 },
      { x: 100, y: 20 },
      { x: 100, y: 100 },
      { x: 20, y: 100 },
    ];

    // 1. Translucent 50% fill on blank layer
    const resHalf = executeLassoFillOnTileGrid({
      grid,
      targetLayerId: 'layer-1',
      dimensions: DIMS,
      polygon: quad,
      fillColorHex: '#ff0000',
      opacity: 0.5,
    });
    expect(resHalf.modified).toBe(true);
    const pxHalf = readPixel(grid, 'layer-1', 60, 60);
    expect(pxHalf[0]).toBe(255);
    expect(pxHalf[1]).toBe(0);
    expect(pxHalf[2]).toBe(0);
    expect(pxHalf[3]).toBeGreaterThanOrEqual(126);
    expect(pxHalf[3]).toBeLessThanOrEqual(129);
    // Outside polygon stays transparent
    expect(readPixel(grid, 'layer-1', 5, 5)[3]).toBe(0);

    // Undo restores clean blank layer
    grid.applyTileDeltas(resHalf.tileDeltas, 'undo');
    expect(readPixel(grid, 'layer-1', 60, 60)[3]).toBe(0);

    // 2. Translucent 50% erase (transparent ink) over opaque blue rectangle
    paintSolidRect(grid, 'layer-1', 10, 10, 120, 120, [0, 0, 255, 255]);
    const resPartialErase = executeLassoFillOnTileGrid({
      grid,
      targetLayerId: 'layer-1',
      dimensions: DIMS,
      polygon: quad,
      fillColorHex: 'rgba(0,0,0,0)',
      opacity: 0.5,
    });
    expect(resPartialErase.modified).toBe(true);
    const pxErasedHalf = readPixel(grid, 'layer-1', 60, 60);
    expect(pxErasedHalf[3]).toBeGreaterThanOrEqual(126);
    expect(pxErasedHalf[3]).toBeLessThanOrEqual(129);
    // Outside lasso stays fully opaque
    expect(readPixel(grid, 'layer-1', 12, 12)[3]).toBe(255);

    // 3. Full 100% transparent-ink erase clears pixels completely
    const resFullErase = executeLassoFillOnTileGrid({
      grid,
      targetLayerId: 'layer-1',
      dimensions: DIMS,
      polygon: quad,
      fillColorHex: 'rgba(0,0,0,0)',
      opacity: 1.0,
    });
    expect(resFullErase.modified).toBe(true);
    expect(readPixel(grid, 'layer-1', 60, 60)[3]).toBe(0);

    // 4. Zero opacity is a clean no-op
    const resZero = executeLassoFillOnTileGrid({
      grid,
      targetLayerId: 'layer-1',
      dimensions: DIMS,
      polygon: quad,
      fillColorHex: '#00ff00',
      opacity: 0,
    });
    expect(resZero.modified).toBe(false);
    expect(resZero.tileDeltas.length).toBe(0);
  });

  it('SelectionOverlay renders regular lasso selections with transparent interior (no blue fill)', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <SelectionOverlay
          selection={makeTriangleLasso()}
          dimensions={DIMS}
          zoom={1}
          onDeselect={() => {}}
          onTransformSelection={() => {}}
          onFillScreentone={() => {}}
          onFillColor={() => {}}
          onClearSelection={() => {}}
          onInvertSelection={() => {}}
        />
      );
    });

    const walk = (node: any, out: any[] = []): any[] => {
      out.push(node);
      for (const child of node.childNodes || []) {
        walk(child, out);
      }
      return out;
    };

    const allNodes = walk(container);
    const styleNodes = allNodes.filter((n) => n.tagName === 'STYLE');
    expect(styleNodes.length).toBeGreaterThan(0);
    const cssText = styleNodes
      .map(
        (s) =>
          (s.textContent || '') +
          (s.childNodes || [])
            .map((c: any) => c.nodeValue || '')
            .join('')
      )
      .join('\n');
    expect(cssText).toContain('fill: none;');
    expect(cssText).not.toContain('rgba(92, 225, 230');

    const pathNodes = allNodes.filter((n) => n.tagName === 'PATH');
    expect(pathNodes.length).toBe(2);
    for (const p of pathNodes) {
      expect(p.getAttribute('fill')).toBe('none');
    }
  });

  it('allows Natural Paint strokes to draw inside a regular lasso selection and clips strictly to the lasso polygon', () => {
    const grid = new SparseTileGrid();
    const lasso = makeTriangleLasso(); // triangle vertices: (40,40), (180,40), (110,180)

    const naturalBs: BrushSettings = {
      preset: 'oil-loaded-impasto',
      size: 28,
      opacity: 1,
      flow: 1,
      spacing: 0.1,
      hardness: 0.85,
      color: '#e11d48',
      minSizeFactor: 0.4,
      usePressure: false,
      smoothing: false,
      stabilization: 0,
      renderMode: 'bristle-ribbon',
      naturalPaint: {
        ...DEFAULT_NATURAL_PAINT_SETTINGS,
        enabled: true,
        paintLoad: 0.95,
        dryBrush: 0.05,
        spatialMixing: false,
      },
      impasto: {
        ...DEFAULT_IMPASTO_SETTINGS,
        enabled: true,
        depth: 0.5,
      },
    };

    const state = createInitialStrokeSessionState();
    const natSession = new NaturalPaintStrokeSession(naturalBs, '#e11d48', 160, 42);
    const p0: Point = { x: 80, y: 80, pressure: 1, width: 28 };
    const p1: Point = { x: 140, y: 80, pressure: 1, width: 28 };
    const p2: Point = { x: 210, y: 80, pressure: 1, width: 28 };
    natSession.appendCubicSegment(p0, { ...p0, x: 100 }, { ...p1, x: 120 }, p1);
    natSession.appendCubicSegment(p1, { ...p1, x: 165 }, { ...p2, x: 190 }, p2);
    state.naturalPaintSession = natSession;

    const dirtyRect = { x: 40, y: 40, width: 200, height: 100 };
    markTouchedTilesInRect(DIMS, state.touchedTiles, 40, 40, 240, 140);

    const postWork = commitRasterStrokeToTiles({
      state,
      helpers: {
        markTouchedTiles: (minX, minY, maxX, maxY) =>
          markTouchedTilesInRect(DIMS, state.touchedTiles, minX, minY, maxX, maxY),
        resolveLiveAntiAlias: () => 2,
        buildLiveBrushOptions: (() => ({})) as any,
        emitLiveSegment: () => {},
        buildTouchedTileSpans: (sx, sy, dw, dh) =>
          buildTouchedTileSpansFromSet(state.touchedTiles, sx, sy, dw, dh),
        resolveEffectiveOpacitySensor: () => undefined,
      },
      grid,
      draftCanvas: null,
      dirtyRect,
      dims: DIMS,
      bs: naturalBs,
      currentTool: 'brush',
      currentLayerId: 'layer-nat',
      activeLayer: {
        id: 'layer-nat',
        name: 'Natural',
        type: 'raster',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        locked: false,
        parentId: null,
      },
      activeSelection: lasso,
      effectiveMode: 'color',
      targetFormat: 'color-32bit',
      isEraser: false,
      isBgEraser: false,
      isMonochrome: false,
      hasWetEdge: false,
      shouldTaper: false,
      strokeColor: '#e11d48',
      allPoints: [p0, p1, p2],
      tailSegments: [],
      toolForHistory: 'brush',
      label: 'Natural Paint Stroke',
      strokeIdForHistory: 'stroke-nat-1',
      enqueueHistoryTask: (fn) => fn(),
      pushHistoryStep: () => {},
    });
    postWork?.();

    // Inside the regular lasso triangle along the stroke (x=110, y=80): painted!
    const insidePx = readPixel(grid, 'layer-nat', 110, 80);
    expect(insidePx[3]).toBeGreaterThan(150);
    expect(insidePx[0]).toBeGreaterThan(100);
    expect(insidePx[0]).toBeGreaterThan(insidePx[1] + 40);

    // Outside the regular lasso triangle along the exact same stroke (x=200, y=80): strictly clipped!
    expect(readPixel(grid, 'layer-nat', 200, 80)[3]).toBe(0);
    // Also outside triangle diagonal edge (x=50, y=120): untouched
    expect(readPixel(grid, 'layer-nat', 50, 120)[3]).toBe(0);
  });

  it('correctly indexes offset full-canvas selection masks away from origin for Natural Paint and standard strokes', () => {
    const grid = new SparseTileGrid();
    // Full-canvas mask with selected square at (120..180, 120..180), far from (0, 0)
    const fullMask = new Uint8Array(DIMS.width * DIMS.height);
    for (let y = 120; y < 180; y++) {
      for (let x = 120; x < 180; x++) {
        fullMask[y * DIMS.width + x] = 255;
      }
    }
    const offsetMaskSelection: CanvasSelection = {
      type: 'mask',
      bounds: { x: 120, y: 120, width: 60, height: 60 },
      mask: fullMask,
      maskWidth: DIMS.width,
      maskHeight: DIMS.height,
    };

    const naturalBs: BrushSettings = {
      preset: 'oil-loaded-impasto',
      size: 32,
      opacity: 1,
      flow: 1,
      spacing: 0.1,
      hardness: 0.85,
      color: '#2563eb',
      minSizeFactor: 0.5,
      usePressure: false,
      smoothing: false,
      stabilization: 0,
      renderMode: 'bristle-ribbon',
      naturalPaint: {
        ...DEFAULT_NATURAL_PAINT_SETTINGS,
        enabled: true,
        paintLoad: 0.95,
        dryBrush: 0.05,
        spatialMixing: false,
      },
      impasto: {
        ...DEFAULT_IMPASTO_SETTINGS,
        enabled: true,
        depth: 0.4,
      },
    };

    const state = createInitialStrokeSessionState();
    const natSession = new NaturalPaintStrokeSession(naturalBs, '#2563eb', 140, 99);
    const p0: Point = { x: 90, y: 150, pressure: 1, width: 32 };
    const p1: Point = { x: 210, y: 150, pressure: 1, width: 32 };
    natSession.appendCubicSegment(p0, { ...p0, x: 130 }, { ...p1, x: 170 }, p1);
    state.naturalPaintSession = natSession;

    const dirtyRect = { x: 70, y: 110, width: 160, height: 80 };
    markTouchedTilesInRect(DIMS, state.touchedTiles, 70, 110, 230, 190);

    commitRasterStrokeToTiles({
      state,
      helpers: {
        markTouchedTiles: (minX, minY, maxX, maxY) =>
          markTouchedTilesInRect(DIMS, state.touchedTiles, minX, minY, maxX, maxY),
        resolveLiveAntiAlias: () => 2,
        buildLiveBrushOptions: (() => ({})) as any,
        emitLiveSegment: () => {},
        buildTouchedTileSpans: (sx, sy, dw, dh) =>
          buildTouchedTileSpansFromSet(state.touchedTiles, sx, sy, dw, dh),
        resolveEffectiveOpacitySensor: () => undefined,
      },
      grid,
      draftCanvas: null,
      dirtyRect,
      dims: DIMS,
      bs: naturalBs,
      currentTool: 'brush',
      currentLayerId: 'layer-mask-nat',
      activeLayer: {
        id: 'layer-mask-nat',
        name: 'Mask Natural',
        type: 'raster',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        locked: false,
        parentId: null,
      },
      activeSelection: offsetMaskSelection,
      effectiveMode: 'color',
      targetFormat: 'color-32bit',
      isEraser: false,
      isBgEraser: false,
      isMonochrome: false,
      hasWetEdge: false,
      shouldTaper: false,
      strokeColor: '#2563eb',
      allPoints: [p0, p1],
      tailSegments: [],
      toolForHistory: 'brush',
      label: 'Natural Paint Offset Mask',
      strokeIdForHistory: 'stroke-nat-mask',
      enqueueHistoryTask: (fn) => fn(),
      pushHistoryStep: () => {},
    });

    // Inside offset mask (150, 150): must receive paint (previously failed with 0 alpha!)
    const insideMaskPx = readPixel(grid, 'layer-mask-nat', 150, 150);
    expect(insideMaskPx[3]).toBeGreaterThan(150);
    expect(insideMaskPx[2]).toBeGreaterThan(100);
    expect(insideMaskPx[2]).toBeGreaterThan(insideMaskPx[0] + 40);

    // Outside offset mask along stroke (95, 150 and 205, 150): must stay empty
    expect(readPixel(grid, 'layer-mask-nat', 95, 150)[3]).toBe(0);
    expect(readPixel(grid, 'layer-mask-nat', 205, 150)[3]).toBe(0);
  });
});
