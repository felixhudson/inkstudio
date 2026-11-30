import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BYTES_1BIT,
  BYTES_8BIT,
  SparseTileGrid,
  TILE_SIZE,
  setPixel1Bit,
  getPixel1Bit,
} from '../tileEngine';
import { documentStore } from '../documentStore';
import {
  useDrawingHistory,
  SelectiveUndoResult,
  UseDrawingHistoryResult,
} from '../../hooks/drawing/useDrawingHistory';
import { useLayerManager } from '../../hooks/useLayerManager';
import { useMultiplayer } from '../../hooks/useMultiplayer';
import { LastStrokeEndState } from '../../hooks/drawing/types';
import {
  multiplayerService,
  CODE_BRUSH_ASSET_DATA,
  CODE_STROKE_START,
  CODE_TILE_DELTA,
  LAYER_PROP_THROTTLE_MS,
} from '../../services/multiplayerService';
import {
  applyConflictAwareTileDeltas,
  resolveContestedTileDelta,
} from '../collabUndoUtils';
import {
  areVectorStrokesEqual,
  diffWireLayerTrees,
  mergeRemoteLayerTree,
  serializeLayerForWire,
  serializeLayersForWireCached,
} from '../collabSyncUtils';
import { validateIncomingRemoteMutation } from '../collabPermissions';
import { resetBrushAssetCache, registerRemoteBrushAsset, computeBrushAssetHash } from '../brushAssetSync';
import type { BrushSettings, LayerItem, VectorStroke } from '../../types/editor';
import type { CollabPeer, MultiplayerMessage, WireLayerItem } from '../../types/multiplayer';

// Minimal valid 1x1 PNG encoded as base64
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_B64}`;

class ShimNode extends EventTarget {
  nodeType = 1;
  nodeName = 'DIV';
  tagName = 'DIV';
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  ownerDocument: any;
  parentNode: any = null;
  childNodes: any[] = [];
  style: Record<string, string> = {};
  constructor(tag = 'DIV', doc?: any) {
    super();
    this.nodeName = tag.toUpperCase();
    this.tagName = this.nodeName;
    this.ownerDocument = doc ?? null;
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
  win.location = { protocol: 'http:', hostname: '127.0.0.1', href: 'http://127.0.0.1/' };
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
  return { doc, win };
}

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  url: string;
  binaryType = 'arraybuffer';
  readyState = 0;
  bufferedAmount = 0;
  sent: any[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: any }) => void) | null = null;
  onclose: ((ev: { reason?: string }) => void) | null = null;
  onerror: ((ev: any) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = MockWebSocket.OPEN;
      this.onopen?.();
    });
  }

  send(data: any) {
    this.sent.push(data);
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
  }

  simulateJson(obj: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(obj) });
  }

  simulateBinary(buf: Uint8Array) {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    this.onmessage?.({ data: ab });
  }
}

function makeLayer(overrides: Partial<LayerItem> = {}): LayerItem {
  return {
    id: overrides.id ?? 'layer-1',
    name: overrides.name ?? 'Layer 1',
    type: overrides.type ?? 'raster',
    visible: overrides.visible ?? true,
    opacity: overrides.opacity ?? 1,
    blendMode: overrides.blendMode ?? 'normal',
    locked: overrides.locked ?? false,
    parentId: overrides.parentId ?? null,
    ...overrides,
  };
}

function makeVectorStroke(id: string, x: number, y: number, color = '#000000'): VectorStroke {
  return {
    id,
    layerId: 'vec-1',
    tool: 'brush',
    knots: [
      { x, y, pressure: 0.7, width: 6, timestamp: 100 },
      { x: x + 20, y: y + 10, pressure: 0.8, width: 7, timestamp: 120 },
    ],
    color,
    baseWidth: 6,
    opacity: 1,
    bounds: { minX: x, minY: y, maxX: x + 20, maxY: y + 10 },
  };
}

function paintRectAndCaptureDeltas(
  grid: SparseTileGrid,
  layerId: string,
  x: number,
  y: number,
  width: number,
  height: number,
  rgba: [number, number, number, number]
) {
  const dirty = { x, y, width, height };
  const before = grid.snapshotTilesInRect(layerId, dirty);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  grid.writeImageData(layerId, { data, width, height }, x, y, 'color-32bit');
  const deltas = grid.computeDeltasFromSnapshot(before, layerId);
  return { dirty, deltas };
}

function simulateRemotePaintOnTile(
  grid: SparseTileGrid,
  layerId: string,
  x: number,
  y: number,
  width: number,
  height: number,
  rgba: [number, number, number, number]
) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  const res = grid.writeImageData(layerId, { data, width, height }, x, y, 'color-32bit');
  for (let ty = res.minTileY; ty <= res.maxTileY; ty++) {
    for (let tx = res.minTileX; tx <= res.maxTileX; tx++) {
      grid.recordRemoteTileMutation(layerId, tx, ty);
    }
  }
}

function readPixel(
  grid: SparseTileGrid,
  layerId: string,
  x: number,
  y: number
): [number, number, number, number] {
  const tile = grid.getTile(layerId, Math.floor(x / TILE_SIZE), Math.floor(y / TILE_SIZE), 0);
  if (!tile) return [0, 0, 0, 0];
  const rgba = grid.getTileAsRGBA(tile);
  const lx = x % TILE_SIZE;
  const ly = y % TILE_SIZE;
  const idx = (ly * TILE_SIZE + lx) * 4;
  return [rgba[idx], rgba[idx + 1], rgba[idx + 2], rgba[idx + 3]];
}

// =========================================================================
// 1. COLLABORATIVE SELECTIVE UNDO/REDO & SAME-TILE OVERWRITE SAFETY
// =========================================================================

describe('Collaborative Selective Undo/Redo & Same-Tile Safety', () => {
  let root: Root | null = null;
  let container: any = null;

  beforeEach(() => {
    vi.restoreAllMocks();
    multiplayerService.disconnect();
    const { doc } = installDomShim();
    container = doc.createElement('div');
    doc.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    multiplayerService.disconnect();
  });

  function mountHistoryHarness(sessionId: string, layers: LayerItem[], activeLayerId = layers[0].id) {
    const sess = documentStore.getOrCreateSession(sessionId);
    const grid = sess.tileGrid;
    const dims = { width: 512, height: 512, dpi: 300 };
    const dimsRef = { current: dims };
    const activeLayerIdRef = { current: activeLayerId };
    const colorModeRef = { current: 'color' as const };
    const layersRef = { current: layers as LayerItem[] | undefined };
    const onUpdateMaskThumbnailRef = { current: undefined };
    const isDrawingRef = { current: false };
    const lastStrokeEndRef = { current: null as LastStrokeEndState | null };
    const abortActiveStrokeRef = { current: vi.fn() };
    const onUpdateLayerThumbnail = vi.fn();

    let api!: UseDrawingHistoryResult;
    const Harness: React.FC = () => {
      api = useDrawingHistory({
        activeSessionId: sessionId,
        tileGrid: grid,
        activeLayerId,
        activeLayerLocked: false,
        dimensions: dims,
        dimensionsRef: dimsRef,
        activeLayerIdRef,
        colorModeRef,
        layersRef,
        onUpdateLayerThumbnail,
        onUpdateMaskThumbnailRef,
        isDrawingRef,
        lastStrokeEndRef,
        abortActiveStrokeRef,
      });
      return null;
    };

    act(() => {
      root!.render(<Harness />);
    });

    return { sess, grid, dims, layersRef, getApi: () => api };
  }

  it('preserves Peer B pixels on contested tile (0,0) when Peer A triggers collaborative Undo, and restores Peer A cleanly on Redo', async () => {
    const sessionId = `collab-same-tile-${Date.now()}`;
    const layer = makeLayer({ id: 'layer-1' });
    const { sess, grid, getApi } = mountHistoryHarness(sessionId, [layer]);

    const sendTilesSpy = vi
      .spyOn(multiplayerService, 'sendTileDeltas')
      .mockReturnValue({ tileCount: 1, pending: false });
    const connSpy = vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    vi.spyOn(multiplayerService, 'getLocalRole').mockReturnValue('editor');
    vi.spyOn(multiplayerService, 'getPeer').mockReturnValue({
      id: 'peer-a',
      name: 'Alice',
      color: '#ff0000',
      role: 'editor',
    });

    // 1. Peer A draws Red at (10..13, 10..13) on tile (0,0)
    act(() => {
      const sA = paintRectAndCaptureDeltas(grid, 'layer-1', 10, 10, 4, 4, [255, 0, 0, 255]);
      getApi().pushHistoryStep('brush', 'Peer A Stroke', null, null, 'layer-1', sA.dirty, sA.deltas, undefined, undefined, 'stroke-a1');
    });

    // 2. Peer B concurrently draws Blue at (100..103, 100..103) on the SAME tile (0,0)
    simulateRemotePaintOnTile(grid, 'layer-1', 100, 100, 4, 4, [0, 0, 255, 255]);

    expect(readPixel(grid, 'layer-1', 10, 10)).toEqual([255, 0, 0, 255]);
    expect(readPixel(grid, 'layer-1', 100, 100)).toEqual([0, 0, 255, 255]);

    sendTilesSpy.mockClear();

    // 3. Peer A triggers collaborative Undo -> Red is removed, Peer B's Blue is NOT wiped by stale beforeData!
    let undoRes: Awaited<ReturnType<UseDrawingHistoryResult['selectiveUndo']>> = null;
    await act(async () => {
      undoRes = await getApi().selectiveUndo('local');
    });

    expect(undoRes).not.toBeNull();
    expect(undoRes!.hadContestedTiles).toBe(true);
    expect(readPixel(grid, 'layer-1', 10, 10)).toEqual([0, 0, 0, 0]);
    expect(readPixel(grid, 'layer-1', 100, 100)).toEqual([0, 0, 255, 255]);
    expect(sendTilesSpy).toHaveBeenCalledTimes(1);
    expect(getApi().canRedo).toBe(true);
    expect(getApi().canUndo).toBe(false);

    // 4. Peer A triggers collaborative Redo immediately -> Red is restored AND Peer B's Blue is STILL intact!
    sendTilesSpy.mockClear();
    let redoRes: Awaited<ReturnType<UseDrawingHistoryResult['selectiveRedo']>> = null;
    await act(async () => {
      redoRes = await getApi().selectiveRedo('local');
    });

    expect(redoRes).not.toBeNull();
    expect(readPixel(grid, 'layer-1', 10, 10)).toEqual([255, 0, 0, 255]);
    expect(readPixel(grid, 'layer-1', 100, 100)).toEqual([0, 0, 255, 255]);
    expect(sendTilesSpy).toHaveBeenCalledTimes(1);
    expect(getApi().canUndo).toBe(true);
    expect(getApi().canRedo).toBe(false);

    connSpy.mockRestore();
    sendTilesSpy.mockRestore();
    await sess.resetHistory();
  });

  it('preserves Peer B overlapping pixels and surfaces a non-intrusive conflictNotice on direct pixel overlap', async () => {
    const sessionId = `collab-overlap-${Date.now()}`;
    const layer = makeLayer({ id: 'layer-1' });
    const { sess, grid, getApi } = mountHistoryHarness(sessionId, [layer]);

    vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    vi.spyOn(multiplayerService, 'getLocalRole').mockReturnValue('editor');
    vi.spyOn(multiplayerService, 'getPeer').mockReturnValue({
      id: 'peer-a',
      name: 'Alice',
      color: '#ff0000',
      role: 'editor',
    });
    vi.spyOn(multiplayerService, 'sendTileDeltas').mockReturnValue({ tileCount: 1, pending: false });

    // Peer A paints Red across x=[10..17], y=[10..13]
    act(() => {
      const sA = paintRectAndCaptureDeltas(grid, 'layer-1', 10, 10, 8, 4, [255, 0, 0, 255]);
      getApi().pushHistoryStep('brush', 'Peer A Stroke', null, null, 'layer-1', sA.dirty, sA.deltas);
    });

    // Peer B paints Blue overlapping x=[14..21], y=[10..13] on the exact same tile (0,0)
    simulateRemotePaintOnTile(grid, 'layer-1', 14, 10, 8, 4, [0, 0, 255, 255]);

    let undoRes: Awaited<ReturnType<UseDrawingHistoryResult['selectiveUndo']>> = null;
    await act(async () => {
      undoRes = await getApi().selectiveUndo('local');
    });

    // Non-overlapped part of Peer A's stroke is undone
    expect(readPixel(grid, 'layer-1', 10, 10)).toEqual([0, 0, 0, 0]);
    // Overlapped part & Peer B's exclusive part keep Peer B's Blue!
    expect(readPixel(grid, 'layer-1', 14, 10)).toEqual([0, 0, 255, 255]);
    expect(readPixel(grid, 'layer-1', 20, 10)).toEqual([0, 0, 255, 255]);
    expect(undoRes!.preservedPeerEdits).toBe(true);
    expect(undoRes!.conflictNotice).toBeTruthy();

    await sess.resetHistory();
  });

  it('skips contested non-invertible operations (liquify/filter) overlapped by a peer without broadcasting stale tiles', async () => {
    const sessionId = `collab-liquify-${Date.now()}`;
    const layer = makeLayer({ id: 'layer-1' });
    const { sess, grid, getApi } = mountHistoryHarness(sessionId, [layer]);

    vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    vi.spyOn(multiplayerService, 'getLocalRole').mockReturnValue('editor');
    vi.spyOn(multiplayerService, 'getPeer').mockReturnValue({
      id: 'peer-a',
      name: 'Alice',
      color: '#ff0000',
      role: 'editor',
    });
    const sendTilesSpy = vi
      .spyOn(multiplayerService, 'sendTileDeltas')
      .mockReturnValue({ tileCount: 1, pending: false });

    // Peer A performs a non-invertible liquify across x=[10..17], y=[10..13]
    act(() => {
      const sA = paintRectAndCaptureDeltas(grid, 'layer-1', 10, 10, 8, 4, [200, 100, 50, 255]);
      getApi().pushHistoryStep('liquify', 'Liquify', null, null, 'layer-1', sA.dirty, sA.deltas);
    });

    // Peer B paints overlapping x=[14..17], y=[10..13]
    simulateRemotePaintOnTile(grid, 'layer-1', 14, 10, 4, 4, [0, 255, 0, 255]);

    sendTilesSpy.mockClear();

    let undoRes: Awaited<ReturnType<UseDrawingHistoryResult['selectiveUndo']>> = null;
    await act(async () => {
      undoRes = await getApi().selectiveUndo('local');
    });

    // Entire contested tile is preserved cleanly without tearing or broadcasting stale pixels
    expect(readPixel(grid, 'layer-1', 10, 10)).toEqual([200, 100, 50, 255]);
    expect(readPixel(grid, 'layer-1', 14, 10)).toEqual([0, 255, 0, 255]);
    expect(undoRes!.preservedPeerEdits).toBe(true);
    expect(undoRes!.conflictNotice).toBeTruthy();
    expect(sendTilesSpy).not.toHaveBeenCalled();

    await sess.resetHistory();
  });

  it('supports conflict-safe contested tile resolution across monochrome-1bit and grayscale-8bit formats', () => {
    // monochrome-1bit: Peer A sets pixel (2,2), Peer B sets pixel (5,5)
    const before1 = new Uint8Array(BYTES_1BIT);
    const after1 = new Uint8Array(BYTES_1BIT);
    setPixel1Bit(after1, 2, 2, 1);
    const current1 = new Uint8Array(after1);
    setPixel1Bit(current1, 5, 5, 1);

    const res1 = resolveContestedTileDelta(
      { format: 'monochrome-1bit', beforeData: before1, afterData: after1 },
      current1,
      'monochrome-1bit',
      'undo',
      false
    );
    expect(res1.action).toBe('replace');
    expect(getPixel1Bit(res1.nextData!, 2, 2)).toBe(0);
    expect(getPixel1Bit(res1.nextData!, 5, 5)).toBe(1);

    // grayscale-8bit: Peer A paints pixel 10 = 200, Peer B paints pixel 20 = 150
    const before8 = new Uint8Array(BYTES_8BIT);
    const after8 = new Uint8Array(BYTES_8BIT);
    after8[10] = 200;
    const current8 = new Uint8Array(after8);
    current8[20] = 150;

    const res8 = resolveContestedTileDelta(
      { format: 'grayscale-8bit', beforeData: before8, afterData: after8 },
      current8,
      'grayscale-8bit',
      'undo',
      false
    );
    expect(res8.action).toBe('replace');
    expect(res8.nextData![10]).toBe(0);
    expect(res8.nextData![20]).toBe(150);

    // Direct applyConflictAwareTileDeltas verifies uncontested vs contested tile delta batching
    const grid = new SparseTileGrid();
    const s = paintRectAndCaptureDeltas(grid, 'l-direct', 0, 0, 4, 4, [10, 20, 30, 255]);
    const directRes = applyConflictAwareTileDeltas(grid, s.deltas, 'undo', {
      actionType: 'brush',
    });
    expect(directRes.appliedDeltas).toHaveLength(1);
    expect(directRes.contestedTileCount).toBe(0);
    expect(grid.getTile('l-direct', 0, 0, 0)).toBeNull();
  });

  it('handles uncontested collaborative Undo followed immediately by Redo and keeps redo intact across remote edits', async () => {
    const sessionId = `collab-undo-redo-${Date.now()}`;
    const layer = makeLayer({ id: 'layer-1' });
    const vecLayer = makeLayer({ id: 'vec-1', type: 'vector', vectorStrokes: [] });
    const { sess, grid, getApi } = mountHistoryHarness(sessionId, [layer, vecLayer], 'layer-1');

    vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    vi.spyOn(multiplayerService, 'getLocalRole').mockReturnValue('editor');
    vi.spyOn(multiplayerService, 'getPeer').mockReturnValue({
      id: 'peer-a',
      name: 'Alice',
      color: '#ff0000',
      role: 'editor',
    });
    vi.spyOn(multiplayerService, 'sendTileDeltas').mockReturnValue({ tileCount: 1, pending: false });

    // Local stroke 1
    act(() => {
      const s1 = paintRectAndCaptureDeltas(grid, 'layer-1', 10, 10, 4, 4, [255, 0, 0, 255]);
      getApi().pushHistoryStep('brush', 'Stroke 1', null, null, 'layer-1', s1.dirty, s1.deltas, undefined, undefined, 's1');
    });

    // Undo local stroke 1
    await act(async () => {
      await getApi().selectiveUndo('local');
    });
    expect(readPixel(grid, 'layer-1', 10, 10)).toEqual([0, 0, 0, 0]);
    expect(getApi().canRedo).toBe(true);

    // Remote peer pushes a vector stroke while local stroke 1 is undone -> MUST NOT wipe local redo stack!
    act(() => {
      const remoteStroke = makeVectorStroke('remote-v1', 30, 30, '#00aa00');
      vecLayer.vectorStrokes = [remoteStroke];
      getApi().pushHistoryStep(
        'brush',
        'Remote Vector Stroke',
        null,
        null,
        'vec-1',
        undefined,
        undefined,
        { before: [], after: [remoteStroke] },
        'peer-b',
        'remote-v1'
      );
    });
    expect(getApi().canRedo).toBe(true);

    // Immediate collaborative Redo restores local stroke 1 cleanly
    await act(async () => {
      await getApi().selectiveRedo('local');
    });
    expect(readPixel(grid, 'layer-1', 10, 10)).toEqual([255, 0, 0, 255]);
    expect(getApi().canRedo).toBe(false);
    expect(getApi().canUndo).toBe(true);
    // Remote vector stroke untouched
    expect(vecLayer.vectorStrokes?.length).toBe(1);
    expect(vecLayer.vectorStrokes?.[0].deleted).toBeFalsy();

    await sess.resetHistory();
  });

  it('tombstones vector strokes on local and remote SELECTIVE_UNDO without erasing peer strokes (including late joiners)', async () => {
    const sessionId = `collab-vec-undo-${Date.now()}`;
    const vecLayer = makeLayer({ id: 'vec-1', type: 'vector', vectorStrokes: [] });
    const { sess, getApi } = mountHistoryHarness(sessionId, [vecLayer], 'vec-1');

    vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    vi.spyOn(multiplayerService, 'getLocalRole').mockReturnValue('editor');
    vi.spyOn(multiplayerService, 'getPeer').mockReturnValue({
      id: 'peer-a',
      name: 'Alice',
      color: '#ff0000',
      role: 'editor',
    });
    const sendSelectiveUndoSpy = vi.spyOn(multiplayerService, 'sendSelectiveUndo').mockImplementation(() => {});
    const sendLayerUpdateSpy = vi.spyOn(multiplayerService, 'sendLayerUpdate').mockImplementation(() => {});

    const strokeA = makeVectorStroke('vec-a1', 10, 10, '#ff0000');
    const strokeB = makeVectorStroke('vec-b1', 80, 80, '#0000ff');
    const lateJoinStrokeC = makeVectorStroke('vec-c-prejoin', 150, 150, '#00ff00');

    // Peer A draws strokeA, Peer B draws strokeB, plus a pre-existing strokeC (not in history)
    act(() => {
      vecLayer.vectorStrokes = [lateJoinStrokeC, strokeA];
      getApi().pushHistoryStep(
        'brush',
        'Vector A',
        null,
        null,
        'vec-1',
        undefined,
        undefined,
        { before: [lateJoinStrokeC], after: [lateJoinStrokeC, strokeA] },
        undefined,
        'vec-a1'
      );
      vecLayer.vectorStrokes = [lateJoinStrokeC, strokeA, strokeB];
      getApi().pushHistoryStep(
        'brush',
        'Remote Vector B',
        null,
        null,
        'vec-1',
        undefined,
        undefined,
        { before: [lateJoinStrokeC, strokeA], after: [lateJoinStrokeC, strokeA, strokeB] },
        'peer-b',
        'vec-b1'
      );
    });

    // Peer A locally undoes strokeA -> ONLY strokeA is marked deleted, strokeB stays active, sends SELECTIVE_UNDO
    await act(async () => {
      await getApi().selectiveUndo('local');
    });
    expect(sendSelectiveUndoSpy).toHaveBeenCalledWith('vec-a1');
    expect(vecLayer.vectorStrokes?.find((s) => s.id === 'vec-a1')?.deleted).toBe(true);
    expect(vecLayer.vectorStrokes?.find((s) => s.id === 'vec-b1')?.deleted).toBeFalsy();

    // Peer A redoes strokeA -> strokeA is un-deleted, strokeB remains intact
    await act(async () => {
      await getApi().selectiveRedo('local');
    });
    expect(sendLayerUpdateSpy).toHaveBeenCalled();
    expect(vecLayer.vectorStrokes?.find((s) => s.id === 'vec-a1')?.deleted).toBeFalsy();
    expect(vecLayer.vectorStrokes?.find((s) => s.id === 'vec-b1')?.deleted).toBeFalsy();

    // Remote SELECTIVE_UNDO for Peer B's strokeB -> marks strokeB deleted, preserves history entry (tombstoned, not spliced)
    const historyLenBefore = sess.history.length;
    await act(async () => {
      await getApi().selectiveUndo('peer-b', 'vec-b1');
    });
    expect(vecLayer.vectorStrokes?.find((s) => s.id === 'vec-b1')?.deleted).toBe(true);
    expect(vecLayer.vectorStrokes?.find((s) => s.id === 'vec-a1')?.deleted).toBeFalsy();
    expect(sess.history.length).toBe(historyLenBefore);
    expect(sess.history.find((h) => h.strokeId === 'vec-b1')?.undone).toBe(true);

    // Remote SELECTIVE_UNDO for a pre-join stroke NOT in local history -> still marks it deleted!
    await act(async () => {
      await getApi().selectiveUndo('peer-c', 'vec-c-prejoin');
    });
    expect(vecLayer.vectorStrokes?.find((s) => s.id === 'vec-c-prejoin')?.deleted).toBe(true);
    expect(vecLayer.vectorStrokes?.find((s) => s.id === 'vec-a1')?.deleted).toBeFalsy();

    await sess.resetHistory();
  });

  it('enforces viewer read-only and reservedByPeerId owner-locks during collaborative selectiveUndo/Redo', async () => {
    const sessionId = `collab-lock-undo-${Date.now()}`;
    const lockedLayer = makeLayer({
      id: 'layer-1',
      ownerPeerId: 'host-1',
      ownerPeerName: 'Host',
      reservedByPeerId: 'host-1',
      reservedByPeerName: 'Host',
    });
    const { sess, grid, getApi } = mountHistoryHarness(sessionId, [lockedLayer]);

    vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    const roleSpy = vi.spyOn(multiplayerService, 'getLocalRole').mockReturnValue('editor');
    vi.spyOn(multiplayerService, 'getPeer').mockReturnValue({
      id: 'peer-a',
      name: 'Alice',
      color: '#ff0000',
      role: 'editor',
    });

    act(() => {
      const s1 = paintRectAndCaptureDeltas(grid, 'layer-1', 10, 10, 4, 4, [255, 0, 0, 255]);
      getApi().pushHistoryStep('brush', 'Stroke 1', null, null, 'layer-1', s1.dirty, s1.deltas);
    });

    // Editor cannot undo on a layer reserved by Host
    let res: SelectiveUndoResult | null = null;
    await act(async () => {
      res = await getApi().selectiveUndo('local');
    });
    expect(readPixel(grid, 'layer-1', 10, 10)).toEqual([255, 0, 0, 255]);
    const lockedResult = res as SelectiveUndoResult | null;
    expect(lockedResult).not.toBeNull();
    expect(lockedResult?.conflictNotice).toMatch(/locked/i);

    // Viewer cannot undo at all
    roleSpy.mockReturnValue('viewer');
    await act(async () => {
      res = await getApi().selectiveUndo('local');
    });
    expect(res).toBeNull();
    expect(readPixel(grid, 'layer-1', 10, 10)).toEqual([255, 0, 0, 255]);

    await sess.resetHistory();
  });
});

// =========================================================================
// 2. FAST DIFFING, THROTTLED LAYER PROPERTIES & CONFLICT-SAFE LAYER TREE MERGE
// =========================================================================

describe('Fast Diffing, Throttled Layer Properties & Conflict-Safe LAYER_TREE_SYNC', () => {
  let root: Root | null = null;
  let container: any = null;

  beforeEach(() => {
    vi.useFakeTimers();
    multiplayerService.disconnect();
    const { doc } = installDomShim();
    container = doc.createElement('div');
    doc.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    multiplayerService.disconnect();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('merges concurrent Peer B layer add + Peer A reorder LAYER_TREE_SYNC cleanly without deleting Peer B new layer', () => {
    const l1 = makeLayer({ id: 'l1', name: 'L1', ownerPeerId: 'peer-a' });
    const l2 = makeLayer({ id: 'l2', name: 'L2', ownerPeerId: 'peer-a' });
    const l3 = makeLayer({ id: 'l3', name: 'Peer B New Layer', ownerPeerId: 'peer-b' });
    const bg = makeLayer({ id: 'layer-bg', name: 'Background' });

    // Peer B locally has [l3, l1, l2, bg] after adding l3
    const peerBLayers = [l3, l1, l2, bg];

    // Concurrently, Peer A reorders l2 above l1 (unaware of l3) -> emits LAYER_TREE_SYNC([l2, l1, bg])
    const peerAReorderWire: WireLayerItem[] = [
      serializeLayerForWire(l2),
      serializeLayerForWire(l1),
      serializeLayerForWire(bg),
    ];

    // Permission gate must allow Peer A's legitimate reorder without falsely rejecting it
    const peerA: CollabPeer = { id: 'peer-a', name: 'Alice', color: '#f00', role: 'editor' };
    const perm = validateIncomingRemoteMutation(
      {
        type: 'LAYER_TREE_SYNC',
        senderId: 'peer-a',
        layers: peerAReorderWire,
        lamport: 5,
      },
      peerA,
      peerBLayers
    );
    expect(perm.allowed).toBe(true);

    // Unauthorized explicit deletion of Peer B's layer via removedLayerIds MUST still be rejected!
    const badDeletePerm = validateIncomingRemoteMutation(
      {
        type: 'LAYER_TREE_SYNC',
        senderId: 'peer-a',
        layers: peerAReorderWire,
        removedLayerIds: ['l3'],
        lamport: 6,
      },
      peerA,
      peerBLayers
    );
    expect(badDeletePerm.allowed).toBe(false);

    // Conflict-safe merge preserves Peer B's l3 AND applies Peer A's reorder!
    const merged = mergeRemoteLayerTree(peerBLayers, peerAReorderWire, undefined, {
      width: 512,
      height: 512,
    });
    expect(merged.nextLayers.map((l) => l.id)).toEqual(['l3', 'l2', 'l1', 'layer-bg']);
    expect(merged.preservedIds).toEqual(['l3']);
    expect(merged.removedIds).toEqual([]);

    // Explicit deletion via removedLayerIds deletes ONLY the explicitly removed layer while preserving l3
    const mergedWithDelete = mergeRemoteLayerTree(
      peerBLayers,
      [serializeLayerForWire(l2), serializeLayerForWire(bg)],
      ['l1'],
      { width: 512, height: 512 }
    );
    expect(mergedWithDelete.nextLayers.map((l) => l.id)).toEqual(['l3', 'l2', 'layer-bg']);
    expect(mergedWithDelete.removedIds).toEqual(['l1']);
    expect(mergedWithDelete.preservedIds).toEqual(['l3']);
  });

  it('keeps activeLayerId on Peer B new layer and preserves cycle-free parentId through useLayerCollabSync.applyRemoteLayerTree', () => {
    const sessionId = `tree-merge-hook-${Date.now()}`;
    const sess = documentStore.getOrCreateSession(sessionId);
    let mgr!: ReturnType<typeof useLayerManager>;

    function Harness() {
      mgr = useLayerManager({
        dimensions: { width: 512, height: 512 },
        activeSessionId: sessionId,
        tileGrid: sess.tileGrid,
      });
      return null;
    }

    act(() => {
      root!.render(<Harness />);
    });

    const folder = makeLayer({ id: 'f1', name: 'Folder', type: 'folder', blendMode: 'pass-through' });
    const l1 = makeLayer({ id: 'l1', name: 'L1' });
    const l2 = makeLayer({ id: 'l2', name: 'L2' });
    const localNew = makeLayer({ id: 'l-peer-b', name: 'Peer B Layer', parentId: 'f1' });
    const bg = makeLayer({ id: 'layer-bg', name: 'Background' });

    act(() => {
      mgr.setLayers([folder, localNew, l1, l2, bg]);
      mgr.setActiveLayerId('l-peer-b');
    });

    // Peer A reorders l2 above l1 and explicitly deletes folder f1 (unaware of localNew inside f1)
    act(() => {
      mgr.applyRemoteLayerTree(
        [serializeLayerForWire(l2), serializeLayerForWire(l1), serializeLayerForWire(bg)],
        ['f1']
      );
    });

    const ids = mgr.layers.map((l) => l.id);
    expect(ids).toContain('l-peer-b');
    expect(ids).not.toContain('f1');
    expect(ids.indexOf('l2')).toBeLessThan(ids.indexOf('l1'));
    // Dangling parentId 'f1' was cleanly reset to null (acyclic, non-orphaned)
    expect(mgr.layers.find((l) => l.id === 'l-peer-b')?.parentId).toBeNull();
    // Peer B's activeLayerId stays on their newly created layer
    expect(mgr.activeLayerId).toBe('l-peer-b');
  });

  it('avoids O(N x 20,000) deep-equal stalls on vectorStrokes while still detecting single-stroke edits', () => {
    const strokes: VectorStroke[] = new Array(20000);
    for (let i = 0; i < 20000; i++) {
      strokes[i] = makeVectorStroke(`st-${i}`, i * 0.1, i * 0.1);
    }

    const vecLayer = makeLayer({
      id: 'vec-heavy',
      type: 'vector',
      vectorStrokes: strokes,
      thumbnailUrl: 'data:thumb-1',
    });
    const otherLayers = Array.from({ length: 20 }, (_, i) =>
      makeLayer({ id: `raster-${i}`, name: `Raster ${i}` })
    );
    const prevSource = [vecLayer, ...otherLayers];
    const prevWire = prevSource.map(serializeLayerForWire);

    // Simulate a thumbnail refresh on the 20k-stroke vector layer (new layer obj, same vectorStrokes ref)
    const nextSource = [{ ...vecLayer, thumbnailUrl: 'data:thumb-2' }, ...otherLayers];
    const startMs = performance.now();
    const nextWire = serializeLayersForWireCached(nextSource, prevSource, prevWire);
    const diff = diffWireLayerTrees(prevWire, nextWire);
    const elapsedMs = performance.now() - startMs;

    expect(diff.kind).toBe('none');
    // Unchanged sibling layers reuse exact wire object reference
    expect(nextWire[1]).toBe(prevWire[1]);
    expect(elapsedMs).toBeLessThan(50);

    // Single stroke deleted in the middle of 20,000 strokes IS detected accurately
    const editedStrokes = strokes.slice();
    editedStrokes[10000] = { ...editedStrokes[10000], deleted: true };
    expect(areVectorStrokesEqual(strokes, editedStrokes)).toBe(false);

    // Identical shallow copy returns true cleanly
    expect(areVectorStrokesEqual(strokes, strokes.slice())).toBe(true);
  });

  it('coalesces rapid LAYER_OPACITY and continuous slider updates with guaranteed trailing-edge final value delivery', () => {
    const sentMessages: MultiplayerMessage[] = [];
    const sendSpy = vi.spyOn(multiplayerService, 'sendMessage').mockImplementation((m) => {
      sentMessages.push(m);
    });
    const connSpy = vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    multiplayerService.setLocalRole('editor');

    // Drag opacity slider rapidly 50 times in a single frame on layer-1, and concurrently on layer-2
    for (let i = 1; i <= 50; i++) {
      multiplayerService.sendLayerOpacity('layer-1', i / 100);
    }
    multiplayerService.sendLayerOpacity('layer-2', 0.8);
    multiplayerService.sendLayerOpacity('layer-2', 0.35);

    // Nothing flooded synchronously during the drag burst
    expect(sentMessages.length).toBe(0);

    // Advance past trailing-edge throttle window
    vi.advanceTimersByTime(LAYER_PROP_THROTTLE_MS + 5);

    expect(sentMessages.length).toBe(2);
    expect(sentMessages[0]).toEqual({
      type: 'LAYER_OPACITY',
      layerId: 'layer-1',
      opacity: 0.5,
    });
    expect(sentMessages[1]).toEqual({
      type: 'LAYER_OPACITY',
      layerId: 'layer-2',
      opacity: 0.35,
    });

    // Continuous adjustment/tone slider updates coalesce and fold cleanly before a discrete toggle
    sentMessages.length = 0;
    multiplayerService.sendLayerUpdate('layer-1', { toneFrequency: 40 });
    multiplayerService.sendLayerUpdate('layer-1', { toneFrequency: 65 });
    multiplayerService.sendLayerUpdate('layer-1', { toneAngle: 30 });
    expect(sentMessages.length).toBe(0);

    vi.advanceTimersByTime(LAYER_PROP_THROTTLE_MS + 5);
    expect(sentMessages.length).toBe(1);
    expect(sentMessages[0]).toMatchObject({
      type: 'LAYER_UPDATE',
      layerId: 'layer-1',
      patch: { toneFrequency: 65, toneAngle: 30 },
    });

    // Pending opacity timer is canceled if layer is deleted before trailing flush
    sentMessages.length = 0;
    multiplayerService.sendLayerOpacity('layer-1', 0.12);
    multiplayerService.sendLayerDelete('layer-1');
    vi.advanceTimersByTime(LAYER_PROP_THROTTLE_MS + 10);
    expect(sentMessages).toEqual([{ type: 'LAYER_DELETE', layerId: 'layer-1' }]);

    sendSpy.mockRestore();
    connSpy.mockRestore();
  });
});

// =========================================================================
// 3. ELIMINATE ROOM-WIDE clearSyncDedupeCaches() STORMS ON PEER JOIN
// =========================================================================

describe('Per-Peer Asset/Tile Deduplication Without Room-Wide Join Storms', () => {
  let root: Root | null = null;
  let container: any;
  const origWs = (globalThis as any).WebSocket;

  beforeEach(() => {
    MockWebSocket.instances = [];
    (globalThis as any).WebSocket = MockWebSocket;
    const { doc } = installDomShim();
    container = doc.createElement('div');
    multiplayerService.disconnect();
    resetBrushAssetCache();
    documentStore.getActiveTileGrid().clearAll();
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    multiplayerService.disconnect();
    (globalThis as any).WebSocket = origWs;
    vi.restoreAllMocks();
  });

  it('does NOT force existing peers to re-broadcast already-sent brush assets or tiles when a 3rd peer joins, and serves newcomers on-demand via BRUSH_ASSET_REQUEST', async () => {
    let api!: ReturnType<typeof useMultiplayer>;

    function Harness() {
      api = useMultiplayer({
        dimensions: { width: 512, height: 512 },
        colorMode: 'color',
        layers: [makeLayer({ id: 'l1' })],
        showToast: vi.fn(),
      });
      return null;
    }

    root = createRoot(container);
    act(() => {
      root!.render(React.createElement(Harness));
    });

    await act(async () => {
      await api.joinRoom('127.0.0.1', 30303, 'Studio', 'PeerA', 'tok');
    });

    const ws = MockWebSocket.instances[0];
    expect(ws).toBeDefined();

    await act(async () => {
      ws.simulateJson({
        type: 'JOIN_ACCEPTED',
        seq: 1,
        targetPeerId: api.myPeer.id,
        roomName: 'Studio',
        peers: [{ id: 'peer-b', name: 'PeerB', color: '#00f', role: 'editor' }],
        hostId: 'peer-b',
        docDimensions: { width: 512, height: 512 },
        colorMode: 'color',
        assignedRole: 'editor',
      });
    });

    const bs: BrushSettings = {
      size: 14,
      minSizeFactor: 0.2,
      color: '#112233',
      opacity: 1,
      flow: 1,
      spacing: 0.1,
      usePressure: true,
      smoothing: true,
      stabilization: 0,
      hardness: 1,
      customTipDataUrl: TINY_PNG_DATA_URL,
    };

    // 1. Peer A sends initial stroke with custom brush tip -> BRUSH_ASSET_DATA sent once
    ws.sent.length = 0;
    multiplayerService.sendStrokeStart('s-1', 'l1', bs, 'brush', {
      x: 10,
      y: 10,
      pressure: 0.8,
      width: 10,
    });
    const initialBinaries = ws.sent.filter((p) => p instanceof Uint8Array) as Uint8Array[];
    expect(initialBinaries.filter((p) => p[2] === CODE_BRUSH_ASSET_DATA)).toHaveLength(1);
    expect(initialBinaries.filter((p) => p[2] === CODE_STROKE_START)).toHaveLength(1);

    // Also stream a populated tile once so its version is cached in sentTileVersions
    const grid = documentStore.getActiveTileGrid();
    paintRectAndCaptureDeltas(grid, 'l1', 0, 0, 16, 16, [120, 120, 120, 255]);
    ws.sent.length = 0;
    multiplayerService.streamLayerTiles('l1', grid);
    expect(
      (ws.sent.filter((p) => p instanceof Uint8Array) as Uint8Array[]).filter(
        (p) => p[2] === CODE_TILE_DELTA
      )
    ).toHaveLength(1);

    // 2. A 3rd peer joins the room -> PEER_JOINED arrives at Peer A
    await act(async () => {
      ws.simulateJson({
        type: 'PEER_JOINED',
        seq: 2,
        peer: { id: 'peer-c', name: 'Newcomer', color: '#0f0', role: 'editor' },
      });
    });

    // 3. Peer A draws another stroke with the same brush -> MUST NOT re-broadcast BRUSH_ASSET_DATA!
    ws.sent.length = 0;
    multiplayerService.sendStrokeStart('s-2', 'l1', bs, 'brush', {
      x: 20,
      y: 20,
      pressure: 0.8,
      width: 10,
    });
    const postJoinBinaries = ws.sent.filter((p) => p instanceof Uint8Array) as Uint8Array[];
    expect(postJoinBinaries.filter((p) => p[2] === CODE_BRUSH_ASSET_DATA)).toHaveLength(0);
    expect(postJoinBinaries.filter((p) => p[2] === CODE_STROKE_START)).toHaveLength(1);

    // Unchanged tiles are STILL deduplicated for room broadcasts, while targeted newcomer streaming works!
    ws.sent.length = 0;
    multiplayerService.streamLayerTiles('l1', grid);
    expect(
      (ws.sent.filter((p) => p instanceof Uint8Array) as Uint8Array[]).filter(
        (p) => p[2] === CODE_TILE_DELTA
      )
    ).toHaveLength(0);

    // Targeted snapshot streaming to peer-c bypasses room dedupe explicitly
    const sendBinarySpy = vi.spyOn(multiplayerService, 'sendBinary');
    multiplayerService.streamLayerTiles('l1', grid, { targetPeerId: 'peer-c' });
    expect(sendBinarySpy).toHaveBeenCalledWith(expect.any(Uint8Array), 'peer-c');

    // 4. Newcomer requests missing brush asset on-demand via BRUSH_ASSET_REQUEST -> Peer A responds targeting peer-c
    const assetBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const assetHash = computeBrushAssetHash(assetBytes);
    registerRemoteBrushAsset(assetHash, 'image/png', assetBytes);

    // Build incoming BRUSH_ASSET_REQUEST binary packet from peer-c to Peer A
    const reqJson = JSON.stringify({
      hash: assetHash,
      targetPeerId: api.myPeer.id,
      senderId: 'peer-c',
    });
    const reqPayload = new TextEncoder().encode(reqJson);
    const reqPacket = new Uint8Array(11 + reqPayload.length);
    const view = new DataView(reqPacket.buffer);
    view.setUint8(0, 0x49);
    view.setUint8(1, 0x4e);
    view.setUint8(2, 0x08); // CODE_BRUSH_ASSET_REQUEST
    view.setUint32(3, 3, true);
    view.setUint32(7, reqPayload.length, true);
    reqPacket.set(reqPayload, 11);

    sendBinarySpy.mockClear();
    await act(async () => {
      ws.simulateBinary(reqPacket);
    });

    expect(sendBinarySpy).toHaveBeenCalledTimes(1);
    const [replyBuf, replyTarget] = sendBinarySpy.mock.calls[0];
    expect((replyBuf as Uint8Array)[2]).toBe(CODE_BRUSH_ASSET_DATA);
    expect(replyTarget).toBe('peer-c');
    expect(multiplayerService.hasSentAssetToPeer('peer-c', assetHash)).toBe(true);
  });

  it('preserves Host dedupe caches on JOIN_REQUEST while streaming snapshot tiles targeted to the newcomer, and records remote tile epochs on incoming BINARY_TILE', async () => {
    let api!: ReturnType<typeof useMultiplayer>;
    const l1 = makeLayer({ id: 'l1' });

    function Harness() {
      api = useMultiplayer({
        dimensions: { width: 512, height: 512 },
        colorMode: 'color',
        layers: [l1],
        showToast: vi.fn(),
      });
      return null;
    }

    root = createRoot(container);
    act(() => {
      root!.render(React.createElement(Harness));
    });

    await act(async () => {
      await api.startHosting('Studio', 30303, 'HostArtist', false);
    });

    const ws = MockWebSocket.instances[0];
    expect(ws).toBeDefined();

    // Host draws a stroke with custom tip -> asset hash cached
    const bs: BrushSettings = {
      size: 12,
      minSizeFactor: 0.2,
      color: '#000000',
      opacity: 1,
      flow: 1,
      spacing: 0.1,
      usePressure: true,
      smoothing: false,
      stabilization: 0,
      hardness: 1,
      customTipDataUrl: TINY_PNG_DATA_URL,
    };
    multiplayerService.sendStrokeStart('h-1', 'l1', bs, 'brush', {
      x: 5,
      y: 5,
      pressure: 0.8,
      width: 8,
    });

    const grid = documentStore.getActiveTileGrid();
    paintRectAndCaptureDeltas(grid, 'l1', 0, 0, 16, 16, [255, 0, 0, 255]);
    multiplayerService.streamLayerTiles('l1', grid);

    // Newcomer joins Host via JOIN_REQUEST
    const sendBinarySpy = vi.spyOn(multiplayerService, 'sendBinary');
    sendBinarySpy.mockClear();
    await act(async () => {
      ws.simulateJson({
        type: 'JOIN_REQUEST',
        senderId: 'guest-3',
        peer: { id: 'guest-3', name: 'Guest3', color: '#3b82f6', role: 'editor' },
      });
    });

    // Snapshot tiles streamed targeted to guest-3
    const targetedTiles = sendBinarySpy.mock.calls.filter(
      ([buf, target]) => (buf as Uint8Array)[2] === CODE_TILE_DELTA && target === 'guest-3'
    );
    expect(targetedTiles.length).toBeGreaterThanOrEqual(1);

    // Host's next stroke with same brush does NOT re-broadcast BRUSH_ASSET_DATA room-wide
    sendBinarySpy.mockClear();
    multiplayerService.sendStrokeStart('h-2', 'l1', bs, 'brush', {
      x: 15,
      y: 15,
      pressure: 0.8,
      width: 8,
    });
    const hostPostJoinAssets = sendBinarySpy.mock.calls.filter(
      ([buf]) => (buf as Uint8Array)[2] === CODE_BRUSH_ASSET_DATA
    );
    expect(hostPostJoinAssets).toHaveLength(0);

    // Incoming remote BINARY_TILE from guest-3 bumps remote tile epoch on activeGrid
    const epochBefore = grid.getTileRemoteEpoch('l1:0:0');
    const remoteGrid = new SparseTileGrid();
    paintRectAndCaptureDeltas(remoteGrid, 'l1', 40, 40, 8, 8, [0, 0, 255, 255]);
    const remoteTile = remoteGrid.getTile('l1', 0, 0, 0)!;
    // Encode binary tile packet via multiplayerService
    const encodedPackets: Uint8Array[] = [];
    sendBinarySpy.mockImplementation((buf) => {
      encodedPackets.push(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
    });
    multiplayerService.sendTileDelta('l1', remoteTile);
    sendBinarySpy.mockRestore();

    expect(encodedPackets.length).toBe(1);
    await act(async () => {
      ws.simulateBinary(encodedPackets[0]);
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(grid.getTileRemoteEpoch('l1:0:0')).toBeGreaterThan(epochBefore);
    expect(readPixel(grid, 'l1', 40, 40)).toEqual([0, 0, 255, 255]);
  });
});
