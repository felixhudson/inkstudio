import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BINARY_MAGIC_0,
  BINARY_MAGIC_1,
  CODE_STROKE_FINISH,
  CODE_TILE_DELTA,
  SYNC_TILE_CODEC_THRESHOLD,
  multiplayerService,
} from '../../services/multiplayerService';
import {
  RemoteTileBatchInfo,
  evaluateIncomingTileOrder,
  useMultiplayer,
} from '../../hooks/useMultiplayer';
import { useCollabSync } from '../../hooks/useCollabSync';
import { createRasterPostPresentWork } from '../../hooks/drawing/brushStrokeSession/pointerUpDirectCommit';
import {
  REMOTE_STROKE_COMMIT_FALLBACK_TIMEOUT_MS,
  RemoteStrokeSession,
} from '../../engine/RemoteStrokeRenderer';
import * as BrushEngine from '../../engine/BrushEngine';
import { documentStore } from '../documentStore';
import {
  BYTES_1BIT,
  BYTES_32BIT,
  BYTES_8BIT,
  SparseTileGrid,
  TILE_SIZE,
  TileBuffer,
  createTileBuffer,
  deserializeMixedTileBatchAsync,
  deserializeTileBatchAsync,
  deserializeTileBufferStrict,
  serializeTileBatchAsync,
  serializeTileBuffer,
  setPixel1Bit,
} from '../tileEngine';
import {
  disposeCompressionWorker,
  lz4CompressAsync,
  lz4CompressBatchAsync,
  lz4DecompressAsync,
  lz4DecompressBatchAsync,
} from '../asyncCompression';
import {
  CompressionRequest,
  processCompressionRequest,
} from '../../workers/compression.worker';
import type { BrushSettings, LayerItem } from '../../types/editor';
import type { MultiplayerMessage, TileStreamMessage } from '../../types/multiplayer';

// =========================================================================
// Lightweight DOM + Canvas2D + Deterministic rAF + Mock Worker harness
// =========================================================================

class MockCanvas2DContext {
  public clearRectCalls: Array<[number, number, number, number]> = [];
  public fillStyle: string = '#000000';
  public strokeStyle: string = '#000000';
  public globalAlpha = 1;
  public globalCompositeOperation: GlobalCompositeOperation = 'source-over';
  public imageSmoothingEnabled = true;

  constructor(public readonly canvas: MockElement) {}

  save() {}
  restore() {}
  resetTransform() {}
  setTransform() {}
  clearRect(x: number, y: number, w: number, h: number) {
    this.clearRectCalls.push([x, y, w, h]);
  }
  beginPath() {}
  rect() {}
  clip() {}
  arc() {}
  fill() {}
  stroke() {}
  fillRect() {}
  drawImage() {}
  translate() {}
  rotate() {}
  scale() {}
}

class MockTextNode {
  public nodeType = 3;
  public nodeName = '#text';
  public parentNode: MockElement | null = null;
  constructor(
    public nodeValue: string,
    public ownerDocument: MockDocument
  ) {}
}

class MockElement extends EventTarget {
  public nodeType = 1;
  public nodeName: string;
  public tagName: string;
  public namespaceURI = 'http://www.w3.org/1999/xhtml';
  public parentNode: MockElement | null = null;
  public childNodes: Array<MockElement | MockTextNode> = [];
  public style: Record<string, string> = {};
  public width = 0;
  public height = 0;
  public clientWidth = 1280;
  public clientHeight = 800;
  public mockCtx2d: MockCanvas2DContext | null = null;

  constructor(
    tag: string,
    public ownerDocument: MockDocument
  ) {
    super();
    this.nodeName = tag.toUpperCase();
    this.tagName = this.nodeName;
  }

  getContext(type: string) {
    if (type !== '2d') return null;
    if (!this.mockCtx2d) {
      this.mockCtx2d = new MockCanvas2DContext(this);
    }
    return this.mockCtx2d;
  }

  appendChild<T extends MockElement | MockTextNode>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  removeChild<T extends MockElement | MockTextNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  insertBefore<T extends MockElement | MockTextNode>(
    child: T,
    ref: MockElement | MockTextNode | null
  ): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const idx = ref ? this.childNodes.indexOf(ref) : -1;
    if (idx >= 0) this.childNodes.splice(idx, 0, child);
    else this.childNodes.push(child);
    return child;
  }

  getBoundingClientRect(): DOMRect {
    return {
      left: 0,
      top: 0,
      right: this.clientWidth,
      bottom: this.clientHeight,
      width: this.clientWidth,
      height: this.clientHeight,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  }
}

class MockDocument extends EventTarget {
  public nodeType = 9;
  public nodeName = '#document';
  public defaultView: unknown = null;
  public documentElement: MockElement;
  public body: MockElement;
  public activeElement: MockElement;

  constructor() {
    super();
    this.documentElement = new MockElement('html', this);
    this.body = new MockElement('body', this);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }

  createElement(tag: string): MockElement {
    return new MockElement(tag, this);
  }
  createTextNode(text: string): MockTextNode {
    return new MockTextNode(text, this);
  }
  createComment(): MockTextNode {
    return new MockTextNode('', this);
  }
}

interface RafController {
  flushNextFrame: () => number;
  pendingCount: () => number;
  scheduledTotal: () => number;
}

function installDomEnv() {
  const prevGlobals: Record<string, unknown> = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    HTMLIFrameElement: (globalThis as any).HTMLIFrameElement,
    Element: (globalThis as any).Element,
    Node: (globalThis as any).Node,
    requestAnimationFrame: (globalThis as any).requestAnimationFrame,
    cancelAnimationFrame: (globalThis as any).cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };

  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  const doc = new MockDocument();
  let nextRafId = 1;
  let scheduledTotal = 0;
  let nowTs = 100;
  const rafQueue = new Map<number, FrameRequestCallback>();

  const requestAnimationFrameMock = (cb: FrameRequestCallback): number => {
    const id = nextRafId++;
    scheduledTotal++;
    rafQueue.set(id, cb);
    return id;
  };
  const cancelAnimationFrameMock = (id: number): void => {
    rafQueue.delete(id);
  };

  class MockHTMLIFrameElement extends MockElement {}
  const win: any = new EventTarget();
  win.document = doc;
  win.innerWidth = 1280;
  win.innerHeight = 800;
  win.devicePixelRatio = 1;
  win.location = { protocol: 'http:', hostname: 'localhost', href: 'http://localhost/' };
  win.HTMLElement = MockElement;
  win.HTMLIFrameElement = MockHTMLIFrameElement;
  win.Element = MockElement;
  win.Node = MockElement;
  win.requestAnimationFrame = requestAnimationFrameMock;
  win.cancelAnimationFrame = cancelAnimationFrameMock;
  doc.defaultView = win;

  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'HTMLElement', { value: MockElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'HTMLIFrameElement', {
    value: MockHTMLIFrameElement,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'Element', { value: MockElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'Node', { value: MockElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    value: requestAnimationFrameMock,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    value: cancelAnimationFrameMock,
    configurable: true,
    writable: true,
  });

  const container = doc.createElement('div');
  doc.body.appendChild(container);

  const raf: RafController = {
    flushNextFrame: () => {
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      nowTs += 16.67;
      for (const [, cb] of entries) {
        cb(nowTs);
      }
      return entries.length;
    },
    pendingCount: () => rafQueue.size,
    scheduledTotal: () => scheduledTotal,
  };

  const cleanup = () => {
    for (const [k, v] of Object.entries(prevGlobals)) {
      if (v === undefined) {
        delete (globalThis as any)[k];
      } else {
        Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
      }
    }
  };

  return { doc, win, container, raf, cleanup };
}

class InProcessCompressionWorker {
  public static postMessageCalls = 0;
  public static lastOps: string[] = [];
  public onmessage: ((event: MessageEvent) => void) | null = null;
  public onerror: ((event: ErrorEvent) => void) | null = null;
  private terminated = false;

  postMessage(request: CompressionRequest, transfer?: Transferable[]) {
    if (this.terminated) return;
    // Ensure caller never passes duplicate ArrayBuffers in transfer list (DataCloneError guard)
    if (transfer) {
      const seen = new Set<Transferable>();
      for (const t of transfer) {
        if (seen.has(t)) {
          throw new Error('DataCloneError: duplicate Transferable buffer');
        }
        seen.add(t);
      }
    }
    InProcessCompressionWorker.postMessageCalls++;
    InProcessCompressionWorker.lastOps.push(request.op);
    queueMicrotask(() => {
      if (this.terminated) return;
      const { response } = processCompressionRequest(request);
      this.onmessage?.({ data: response } as MessageEvent);
    });
  }

  terminate() {
    this.terminated = true;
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

function makeTestBrush(overrides?: Partial<BrushSettings>): BrushSettings {
  return {
    preset: 'g-pen',
    brushName: 'G-Pen',
    size: 16,
    minSizeFactor: 0.1,
    color: '#112233',
    opacity: 0.9,
    flow: 1,
    spacing: 0.12,
    usePressure: true,
    smoothing: true,
    stabilization: 0,
    hardness: 1,
    useGpu: true,
    ...overrides,
  };
}

function makeSolidTileBytes(r: number, g: number, b: number, a: number = 255): Uint8Array {
  const buf = new Uint8Array(BYTES_32BIT);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
  }
  return buf;
}

function bytesEqual(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

function emitIncoming(msg: MultiplayerMessage) {
  (multiplayerService as unknown as { notifyHandlers: (m: MultiplayerMessage) => void }).notifyHandlers(
    msg
  );
}

// =========================================================================
// 1. rAF-BATCHED INCOMING BINARY_TILE INGESTION
// =========================================================================

describe('1. rAF-Batched Incoming BINARY_TILE Ingestion', () => {
  let env: ReturnType<typeof installDomEnv>;
  let root: Root | null = null;

  beforeEach(() => {
    env = installDomEnv();
    multiplayerService.disconnect();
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
    documentStore.getActiveTileGrid().clearAll();
    vi.restoreAllMocks();
    env.cleanup();
  });

  it('SparseTileGrid.setTile respects optional suppressNotify parameter while preserving default notify behavior', () => {
    const grid = new SparseTileGrid();
    const notifySpy = vi.spyOn(grid, 'notifyChange');

    const t1 = createTileBuffer('layer-1', 0, 0, 'color-32bit');
    const t2 = createTileBuffer('layer-1', 1, 0, 'color-32bit');

    // Default suppressNotify=false invokes notifyChange
    grid.setTile('layer-1', 0, 0, t1);
    expect(notifySpy).toHaveBeenCalledTimes(1);

    // suppressNotify=true applies tile without triggering notifyChange
    grid.setTile('layer-1', 1, 0, t2, true);
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(grid.getTile('layer-1', 1, 0, 0)).toBe(t2);
  });

  it('coalesces a burst of 64+ incoming BINARY_TILE packets into a single notifyChange and single thumbnail callback per layer per frame', () => {
    const grid = documentStore.getActiveTileGrid();
    const notifySpy = vi.spyOn(grid, 'notifyChange');
    const appliedCalls: Array<{ layerId: string; info?: RemoteTileBatchInfo }> = [];

    function Harness() {
      useMultiplayer({
        dimensions: { width: 4096, height: 4096 },
        colorMode: 'color',
        layers: [makeLayer({ id: 'layer-1' }), makeLayer({ id: 'layer-2' })],
        onRemoteTileApplied: (layerId, info) => {
          appliedCalls.push({ layerId, info });
        },
        showToast: () => {},
      });
      return null;
    }

    root = createRoot(env.container as unknown as HTMLElement);
    act(() => {
      root!.render(<Harness />);
    });

    notifySpy.mockClear();

    const redTile = makeSolidTileBytes(255, 0, 0);
    const greenTile = makeSolidTileBytes(0, 255, 0);
    const blueTile = makeSolidTileBytes(0, 0, 255);

    // Burst 72 incoming BINARY_TILE packets in a single frame:
    // - 64 distinct tiles on layer-1 (8x8 grid)
    // - 4 overwritten updates on layer-1:(0,0) -> must coalesce to newest authoritative state (green)
    // - 4 distinct tiles on layer-2
    let seq = 100;
    act(() => {
      for (let ty = 0; ty < 8; ty++) {
        for (let tx = 0; tx < 8; tx++) {
          emitIncoming({
            type: 'BINARY_TILE',
            senderId: 'peer-a',
            seq: seq++,
            layerId: 'layer-1',
            tileX: tx,
            tileY: ty,
            format: 'color-32bit',
            version: seq,
            data: redTile,
          });
        }
      }
      // Coalesced duplicate updates on (0, 0) within same frame
      for (let k = 0; k < 4; k++) {
        emitIncoming({
          type: 'BINARY_TILE',
          senderId: 'peer-a',
          seq: seq++,
          layerId: 'layer-1',
          tileX: 0,
          tileY: 0,
          format: 'color-32bit',
          version: seq,
          data: k === 3 ? greenTile : redTile,
        });
      }
      // 4 tiles on a second layer
      for (let tx = 0; tx < 4; tx++) {
        emitIncoming({
          type: 'BINARY_TILE',
          senderId: 'peer-a',
          seq: seq++,
          layerId: 'layer-2',
          tileX: tx,
          tileY: 0,
          format: 'color-32bit',
          version: seq,
          data: blueTile,
        });
      }
    });

    // BEFORE rAF fires: ZERO synchronous compositor redraws, ZERO thumbnail calls, only 1 rAF scheduled!
    expect(notifySpy).toHaveBeenCalledTimes(0);
    expect(appliedCalls).toHaveLength(0);
    expect(env.raf.pendingCount()).toBe(1);

    // Flush the single animation frame -> all tiles apply in one batch!
    act(() => {
      env.raf.flushNextFrame();
    });

    // EXACTLY ONE notifyChange for all 72 packets!
    expect(notifySpy).toHaveBeenCalledTimes(1);
    // EXACTLY ONE thumbnail callback per touched layerId (layer-1 and layer-2)!
    expect(appliedCalls).toHaveLength(2);
    const l1Call = appliedCalls.find((c) => c.layerId === 'layer-1')!;
    const l2Call = appliedCalls.find((c) => c.layerId === 'layer-2')!;
    expect(l1Call.info?.appliedCount).toBe(64);
    expect(l2Call.info?.appliedCount).toBe(4);

    // Verify grid state: all 64 tiles on layer-1 + 4 on layer-2 exist, and (0,0) has the newest coalesced green pixels
    expect(grid.getLayerTiles('layer-1', 0)).toHaveLength(64);
    expect(grid.getLayerTiles('layer-2', 0)).toHaveLength(4);
    const tile00 = grid.getTile('layer-1', 0, 0, 0)!;
    expect(tile00.data![0]).toBe(0);
    expect(tile00.data![1]).toBe(255);
    expect(tile00.data![2]).toBe(0);
  });

  it('drops stale queued tiles when LAYER_CLEAR arrives before the frame flushes', () => {
    const grid = documentStore.getActiveTileGrid();
    const layerActions: MultiplayerMessage[] = [];

    function Harness() {
      useMultiplayer({
        dimensions: { width: 1024, height: 1024 },
        colorMode: 'color',
        layers: [makeLayer({ id: 'layer-1' })],
        onRemoteLayerAction: (m) => {
          layerActions.push(m);
          if (m.type === 'LAYER_CLEAR') {
            grid.clearLayer(m.layerId);
          }
        },
        showToast: () => {},
      });
      return null;
    }

    root = createRoot(env.container as unknown as HTMLElement);
    act(() => {
      root!.render(<Harness />);
    });

    act(() => {
      emitIncoming({
        type: 'BINARY_TILE',
        senderId: 'peer-a',
        seq: 10,
        layerId: 'layer-1',
        tileX: 0,
        tileY: 0,
        format: 'color-32bit',
        version: 1,
        data: makeSolidTileBytes(255, 0, 0),
      });
      emitIncoming({
        type: 'LAYER_CLEAR',
        senderId: 'peer-a',
        seq: 11,
        layerId: 'layer-1',
      });
    });

    act(() => {
      env.raf.flushNextFrame();
    });

    expect(layerActions.some((m) => m.type === 'LAYER_CLEAR')).toBe(true);
    // Pre-clear queued tile must NOT resurrect after LAYER_CLEAR!
    expect(grid.getTile('layer-1', 0, 0, 0)).toBeNull();
  });
});

// =========================================================================
// 2. OFF-MAIN-THREAD MULTI-TILE LZ4 CODEC PARITY & SHARED TEXT CODECS
// =========================================================================

describe('2. Off-Main-Thread Multi-Tile LZ4 Codec Parity & Adaptive Pipeline', () => {
  let env: ReturnType<typeof installDomEnv>;
  const origWorker = (globalThis as any).Worker;

  beforeEach(() => {
    env = installDomEnv();
    disposeCompressionWorker();
    InProcessCompressionWorker.postMessageCalls = 0;
    InProcessCompressionWorker.lastOps = [];
    multiplayerService.disconnect();
  });

  afterEach(() => {
    disposeCompressionWorker();
    if (origWorker === undefined) {
      delete (globalThis as any).Worker;
    } else {
      (globalThis as any).Worker = origWorker;
    }
    multiplayerService.disconnect();
    vi.restoreAllMocks();
    env.cleanup();
  });

  function buildMixedTestTiles(): TileBuffer[] {
    // 1. 32-bit solid tile (highly compressible LZ4)
    const tColorSolid = createTileBuffer('layer-1', 0, 0, 'color-32bit');
    tColorSolid.data!.set(makeSolidTileBytes(0x3a, 0x7b, 0xc2, 0xff));
    tColorSolid.version = 10;

    // 2. 32-bit incompressible pseudo-random tile (triggers RAW codec fallback)
    const tColorNoise = createTileBuffer('layer-1', 1, 0, 'color-32bit');
    let seed = 0xdeadbeef;
    for (let i = 0; i < BYTES_32BIT; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      tColorNoise.data![i] = (seed >>> 24) & 0xff;
    }
    tColorNoise.version = 11;

    // 3. 8-bit grayscale patterned tile
    const tGray = createTileBuffer('layer-1', 2, 0, 'grayscale-8bit');
    for (let i = 0; i < BYTES_8BIT; i++) {
      tGray.data![i] = (i >> 4) & 0xff;
    }
    tGray.version = 12;

    // 4. 1-bit monochrome sparse ink tile
    const tMono = createTileBuffer('layer-2', 3, 4, 'monochrome-1bit');
    for (let x = 10; x < 120; x++) {
      setPixel1Bit(tMono.data!, x, 64, true);
    }
    tMono.version = 13;

    // 5. Deletion tombstone tile (data === null)
    const tTombstone: TileBuffer = {
      layerId: 'layer-2',
      tileX: 5,
      tileY: 6,
      format: 'color-32bit',
      data: null,
      dirty: true,
      version: 0,
      isPagedToDisk: false,
      lastAccessTimestamp: 0,
      lod: 0,
    };

    return [tColorSolid, tColorNoise, tGray, tMono, tTombstone];
  }

  it('preserves exact byte parity between async worker batch codec and synchronous serializeTileBuffer/deserializeTileBufferStrict', async () => {
    const tiles = buildMixedTestTiles();
    const syncPackets = tiles.map(serializeTileBuffer);

    // 1. Headless fallback (no Worker, no Tauri)
    delete (globalThis as any).Worker;
    const fallbackPackets = await serializeTileBatchAsync(tiles);
    expect(fallbackPackets).toHaveLength(tiles.length);
    for (let i = 0; i < tiles.length; i++) {
      expect(bytesEqual(fallbackPackets[i], syncPackets[i])).toBe(true);
    }

    const fallbackDecoded = await deserializeMixedTileBatchAsync(
      fallbackPackets.map((packet, idx) => ({ layerId: tiles[idx].layerId, packet }))
    );
    for (let i = 0; i < tiles.length; i++) {
      const syncTile = deserializeTileBufferStrict(tiles[i].layerId, syncPackets[i]);
      expect(fallbackDecoded[i]?.tileX).toBe(syncTile?.tileX);
      expect(fallbackDecoded[i]?.tileY).toBe(syncTile?.tileY);
      expect(fallbackDecoded[i]?.format).toBe(syncTile?.format);
      expect(fallbackDecoded[i]?.version).toBe(syncTile?.version);
      expect(bytesEqual(fallbackDecoded[i]!.data, syncTile!.data)).toBe(true);
    }

    // 2. Web Worker path (mock Worker powered by real compression.worker.ts handler)
    (globalThis as any).Worker = InProcessCompressionWorker;
    disposeCompressionWorker();

    const workerPackets = await serializeTileBatchAsync(tiles);
    expect(InProcessCompressionWorker.lastOps).toContain('lz4-compress-batch');
    expect(workerPackets).toHaveLength(tiles.length);
    for (let i = 0; i < tiles.length; i++) {
      // Exact byte-for-byte wire parity with synchronous serializeTileBuffer!
      expect(bytesEqual(workerPackets[i], syncPackets[i])).toBe(true);
    }

    const workerDecoded = await deserializeTileBatchAsync('layer-1', workerPackets);
    expect(InProcessCompressionWorker.lastOps).toContain('lz4-decompress-batch');
    for (let i = 0; i < tiles.length; i++) {
      const syncTile = deserializeTileBufferStrict('layer-1', syncPackets[i]);
      expect(workerDecoded[i]?.tileX).toBe(syncTile?.tileX);
      expect(workerDecoded[i]?.tileY).toBe(syncTile?.tileY);
      expect(workerDecoded[i]?.format).toBe(syncTile?.format);
      expect(workerDecoded[i]?.version).toBe(syncTile?.version);
      expect(bytesEqual(workerDecoded[i]!.data, syncTile!.data)).toBe(true);
    }

    // 3. Corrupt LZ4 packet & truncated SOLID packet inside a batch return null without breaking valid siblings
    const withCorrupt = [...workerPackets];
    const corruptSolid = workerPackets[0].subarray(0, 16); // truncated SOLID RGBA payload
    const corruptLz4 = workerPackets[2].slice();
    corruptLz4[14] = 0xff; // corrupt LZ4 token/overflow on patterned 8-bit LZ4 tile
    corruptLz4[15] = 0xff;
    withCorrupt[0] = corruptSolid;
    withCorrupt[2] = corruptLz4;
    const partialDecoded = await deserializeTileBatchAsync('layer-1', withCorrupt);
    expect(partialDecoded[0]).toBeNull();
    expect(partialDecoded[2]).toBeNull();
    expect(bytesEqual(partialDecoded[1]!.data, tiles[1].data)).toBe(true);
    expect(bytesEqual(partialDecoded[3]!.data, tiles[3].data)).toBe(true);

    // 4. Single-block worker LZ4 helpers preserve lossless parity
    const sample = new Uint8Array(BYTES_1BIT);
    sample.fill(0x5a);
    const comp = await lz4CompressAsync(sample);
    const decomp = await lz4DecompressAsync(comp, sample.byteLength);
    expect(bytesEqual(decomp, sample)).toBe(true);

    // Also test direct batch worker helpers
    const batchComp = await lz4CompressBatchAsync([sample]);
    const batchDecomp = await lz4DecompressBatchAsync([
      { codec: batchComp[0].codec, expectedLen: sample.byteLength, data: batchComp[0].data },
    ]);
    expect(bytesEqual(batchDecomp[0], sample)).toBe(true);
  });

  it('offloads incoming BINARY_TILE bursts (> 4 tiles) to worker batch decode while preserving FIFO ordering with STROKE_FINISH and keeping <= 4 tiles synchronous', async () => {
    (globalThis as any).Worker = InProcessCompressionWorker;
    disposeCompressionWorker();

    const received: MultiplayerMessage[] = [];
    const unsub = multiplayerService.onMessage((m) => received.push(m));

    // Helper to build raw wire CODE_TILE_DELTA and CODE_STROKE_FINISH frames
    const sentFrames: Uint8Array[] = [];
    const sendSpy = vi.spyOn(multiplayerService, 'sendBinary').mockImplementation((buf) => {
      sentFrames.push(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
    });
    const connSpy = vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    (multiplayerService as any).currentPeer = { id: 'sender-1', name: 'Sender', color: '#f00' };
    multiplayerService.setLocalRole('editor');

    // Use patterned (non-uniform) tile data so it exercises the LZ4 worker batch path rather than TILE_CODEC_SOLID
    const tileData = makeSolidTileBytes(12, 34, 56, 255);
    tileData[0] = 200;
    tileData[4] = 100;
    const makeTileFrame = (tx: number, seq: number): ArrayBuffer => {
      sentFrames.length = 0;
      const t = createTileBuffer('layer-1', tx, 0, 'color-32bit');
      t.data!.set(tileData);
      multiplayerService.sendTileDelta('layer-1', t);
      const raw = sentFrames[0].slice();
      new DataView(raw.buffer).setUint32(3, seq, true);
      return toArrayBuffer(raw);
    };
    const makeFinishFrame = (strokeId: string, seq: number): ArrayBuffer => {
      sentFrames.length = 0;
      multiplayerService.sendStrokeFinish(
        strokeId,
        'layer-1',
        { x: 100, y: 100, pressure: 0.5, width: 8 },
        undefined,
        undefined,
        { expectedTileCount: 12 }
      );
      const raw = sentFrames[0].slice();
      new DataView(raw.buffer).setUint32(3, seq, true);
      return toArrayBuffer(raw);
    };

    const rawFrames: ArrayBuffer[] = [];
    for (let i = 0; i < 12; i++) {
      rawFrames.push(makeTileFrame(i, 500 + i));
    }
    const finishFrame = makeFinishFrame('stroke-burst-1', 512);

    sendSpy.mockRestore();
    connSpy.mockRestore();
    (multiplayerService as any).currentPeer = null;

    // Feed 12 binary tile frames followed by STROKE_FINISH into handleIncomingBinaryPayload
    const handleBin = (multiplayerService as any).handleIncomingBinaryPayload.bind(multiplayerService);
    for (let i = 0; i < rawFrames.length; i++) {
      handleBin(rawFrames[i]);
    }
    handleBin(finishFrame);

    // First 4 tiles decoded synchronously immediately; remaining 8 tiles + STROKE_FINISH queued for off-thread batch decode!
    expect(received.filter((m) => m.type === 'BINARY_TILE')).toHaveLength(SYNC_TILE_CODEC_THRESHOLD);
    expect(received.some((m) => m.type === 'STROKE_FINISH')).toBe(false);
    expect(multiplayerService.hasPendingIncomingTilesForLayer('layer-1')).toBe(true);

    // Wait for worker microtasks to drain
    await new Promise((r) => setTimeout(r, 10));

    expect(InProcessCompressionWorker.lastOps).toContain('lz4-decompress-batch');
    expect(received).toHaveLength(13);
    // Strict FIFO order: ALL 12 BINARY_TILE messages arrive BEFORE STROKE_FINISH!
    for (let i = 0; i < 12; i++) {
      expect(received[i].type).toBe('BINARY_TILE');
      if (received[i].type === 'BINARY_TILE') {
        expect((received[i] as TileStreamMessage).tileX).toBe(i);
        expect(received[i].seq).toBe(500 + i);
      }
    }
    expect(received[12].type).toBe('STROKE_FINISH');
    expect(multiplayerService.hasPendingIncomingTilesForLayer('layer-1')).toBe(false);

    unsub();
  });

  it('reuses module-level TextEncoder/TextDecoder singletons with zero per-packet allocations', () => {
    const encoderSpy = vi.spyOn(globalThis, 'TextEncoder');
    const decoderSpy = vi.spyOn(globalThis, 'TextDecoder');
    const sent: Uint8Array[] = [];
    const sendSpy = vi.spyOn(multiplayerService, 'sendBinary').mockImplementation((buf) => {
      sent.push(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
    });
    const connSpy = vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    (multiplayerService as any).currentPeer = { id: 'peer-x', name: 'X', color: '#0ff' };
    multiplayerService.setLocalRole('editor');

    const tile = createTileBuffer('layer-1', 0, 0, 'color-32bit');
    multiplayerService.sendStrokeStart('st-enc', 'layer-1', makeTestBrush(), 'brush', {
      x: 5,
      y: 5,
      pressure: 0.7,
      width: 6,
    });
    multiplayerService.sendStrokeChunk('st-enc', [{ x: 10, y: 12, pressure: 0.8, width: 7 }]);
    multiplayerService.sendTileDelta('layer-1', tile);
    multiplayerService.sendStrokeFinish('st-enc', 'layer-1', { x: 15, y: 15, pressure: 0.2, width: 2 });
    multiplayerService.sendSelectiveUndo('st-enc');
    multiplayerService.sendLayerMaskSolid('layer-1', 512, 512, 255, true);
    multiplayerService.sendCameraSync(
      {
        centerX: 256,
        centerY: 256,
        zoom: 1,
        rotation: 0,
        flipX: false,
        flipY: false,
        viewportWidth: 1280,
        viewportHeight: 800,
      },
      true
    );

    for (const pkt of sent) {
      multiplayerService.decodeBinaryPacket(toArrayBuffer(pkt));
    }

    expect(encoderSpy).toHaveBeenCalledTimes(0);
    expect(decoderSpy).toHaveBeenCalledTimes(0);

    sendSpy.mockRestore();
    connSpy.mockRestore();
    (multiplayerService as any).currentPeer = null;
  });
});

// =========================================================================
// 3. ZERO-FLICKER STROKE COMMIT HANDOFF (STROKE_FINISH <-> BINARY_TILE)
// =========================================================================

describe('3. Zero-Flicker Stroke Commit Handoff (STROKE_FINISH <-> BINARY_TILE)', () => {
  let env: ReturnType<typeof installDomEnv>;
  let root: Root | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    env = installDomEnv();
    multiplayerService.disconnect();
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
    documentStore.getActiveTileGrid().clearAll();
    vi.restoreAllMocks();
    vi.useRealTimers();
    env.cleanup();
  });

  it('sender side orders CODE_STROKE_FINISH strictly AFTER all > 32 BINARY_TILE packets and embeds expectedTileCount', async () => {
    const sentPackets: Uint8Array[] = [];
    const sendSpy = vi.spyOn(multiplayerService, 'sendBinary').mockImplementation((buf) => {
      sentPackets.push(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
    });
    const connSpy = vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    (multiplayerService as any).currentPeer = { id: 'artist-1', name: 'Artist', color: '#f43f5e' };
    multiplayerService.setLocalRole('editor');

    // Create a large raster stroke touching 40 tiles (> 32 paced threshold)
    const grid = new SparseTileGrid();
    const beforeSnap = new Map<string, { format: 'color-32bit'; data: Uint8Array | null }>();
    for (let i = 0; i < 40; i++) {
      beforeSnap.set(`layer-1:${i}:0`, { format: 'color-32bit', data: null });
      const tile = createTileBuffer('layer-1', i, 0, 'color-32bit');
      tile.data![0] = 255;
      tile.data![3] = 255;
      grid.setTile('layer-1', i, 0, tile, true);
    }

    const postPresent = createRasterPostPresentWork(
      grid,
      beforeSnap,
      'layer-1',
      { x: 0, y: 0, width: 40 * TILE_SIZE, height: TILE_SIZE },
      'brush',
      'Large Brush',
      'stroke-40-tiles',
      () => {},
      () => {}
    );

    const res = postPresent();
    expect(res.sentTileCount).toBe(40);
    expect(res.pendingTileFlush).toBe(true);

    // Mimic pointerUpHandler calling enqueueAfterStrokeTiles -> onCollabStrokeFinish -> sendStrokeFinish
    let finishCallbackInvoked = false;
    const queued = multiplayerService.enqueueAfterStrokeTiles('stroke-40-tiles', () => {
      finishCallbackInvoked = true;
      multiplayerService.sendStrokeFinish('stroke-40-tiles', 'layer-1', {
        x: 9000,
        y: 120,
        pressure: 0.2,
        width: 4,
      });
    });
    expect(queued).toBe(true);

    // Before pacing finishes, STROKE_FINISH must NOT have been sent!
    expect(finishCallbackInvoked).toBe(false);
    expect(sentPackets.some((p) => p[2] === CODE_STROKE_FINISH)).toBe(false);

    // Advance timers so all 3 paced chunks (16 + 16 + 8) flush off-thread and hit the barrier
    await vi.advanceTimersByTimeAsync(50);

    expect(finishCallbackInvoked).toBe(true);
    const tilePacketIndices = sentPackets
      .map((p, idx) => (p[2] === CODE_TILE_DELTA ? idx : -1))
      .filter((idx) => idx >= 0);
    const finishIndex = sentPackets.findIndex((p) => p[2] === CODE_STROKE_FINISH);

    expect(tilePacketIndices).toHaveLength(40);
    expect(finishIndex).toBeGreaterThan(tilePacketIndices[tilePacketIndices.length - 1]);

    // Verify wire compatibility & expectedTileCount metadata on decoded CODE_STROKE_FINISH
    const finishPkt = sentPackets[finishIndex];
    expect(finishPkt[0]).toBe(BINARY_MAGIC_0);
    expect(finishPkt[1]).toBe(BINARY_MAGIC_1);
    expect(finishPkt[2]).toBe(CODE_STROKE_FINISH);
    const decodedFinish = multiplayerService.decodeBinaryPacket(toArrayBuffer(finishPkt));
    expect(decodedFinish?.type).toBe('STROKE_FINISH');
    if (decodedFinish?.type === 'STROKE_FINISH') {
      expect(decodedFinish.strokeId).toBe('stroke-40-tiles');
      expect(decodedFinish.expectedTileCount).toBe(40);
    }

    sendSpy.mockRestore();
    connSpy.mockRestore();
    (multiplayerService as any).currentPeer = null;
  });

  it('receiver side keeps remote stroke preview visible across > 32 tiles until full BINARY_TILE batch lands and presents, then disposes cleanly', async () => {
    vi.spyOn(BrushEngine, 'canUseWebGlForBrush').mockReturnValue(true);
    vi.spyOn(BrushEngine, 'flushGpuDabs').mockReturnValue(true);

    const origWs = (globalThis as any).WebSocket;
    class OpenMockWs {
      static OPEN = 1;
      readyState = 1;
      binaryType = 'arraybuffer';
      bufferedAmount = 0;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: any }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        queueMicrotask(() => this.onopen?.());
      }
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    (globalThis as any).WebSocket = OpenMockWs;

    try {
      const grid = documentStore.getActiveTileGrid();
      const orderLog: string[] = [];
      const origNotify = grid.notifyChange.bind(grid);
      vi.spyOn(grid, 'notifyChange').mockImplementation((imm) => {
        orderLog.push('grid.notifyChange');
        origNotify(imm);
      });

      const thumbUpdates: string[] = [];
      let collab!: ReturnType<typeof useCollabSync>;
      const stableLayers = [makeLayer({ id: 'layer-1' })];
      const noop = () => {};

      function CollabHarness() {
        const pushRef = React.useRef(null);
        const undoRef = React.useRef(noop);
        collab = useCollabSync({
          hasOpenDocument: true,
          dimensions: { width: 4096, height: 1024 },
          colorMode: 'color',
          layers: stableLayers,
          activeLayerId: 'layer-1',
          selectedLayerIds: ['layer-1'],
          pushHistoryStepRef: pushRef,
          selectiveUndoRef: undoRef,
          resetZoomAndCenter: noop,
          setLayers: noop,
          setActiveLayerId: noop,
          toggleLock: noop,
          addLayer: () => makeLayer(),
          addRemoteLayer: noop,
          deleteLayer: noop,
          deleteRemoteLayer: noop,
          applyRemoteLayerUpdate: noop,
          applyRemoteLayerTree: noop,
          applyRemoteMaskData: noop,
          deleteSelectedLayers: noop,
          groupSelectedLayers: noop,
          syncRemoteDocument: noop,
          renameLayer: noop,
          toggleVisibility: noop,
          setOpacity: noop,
          clearActiveLayer: noop,
          updateLayerThumbnail: (id) => {
            thumbUpdates.push(id);
          },
          showToast: noop,
        });
        return null;
      }

      root = createRoot(env.container as unknown as HTMLElement);
      act(() => {
        root!.render(<CollabHarness />);
      });

      await act(async () => {
        await collab.joinRoom('127.0.0.1', 30303, 'HandoffRoom', 'Receiver', 'tok');
      });
      expect(collab.isConnected).toBe(true);

      const releaseSpy = vi
        .spyOn(collab.remoteDraftManager, 'release')
        .mockImplementation((peerId) => {
          orderLog.push('draft.release');
          return Object.getPrototypeOf(collab.remoteDraftManager).release.call(
            collab.remoteDraftManager,
            peerId
          );
        });

      // 1. Remote peer starts & streams a large stroke spanning 40 tiles
      act(() => {
        emitIncoming({
          type: 'STROKE_START',
          senderId: 'peer-remote',
          strokeId: 'remote-big-stroke',
          peerId: 'peer-remote',
          peerName: 'Remote',
          peerColor: '#10b981',
          layerId: 'layer-1',
          tool: 'brush',
          brushSettings: makeTestBrush(),
          startPoint: { x: 20, y: 20, pressure: 0.8, width: 12 },
        });
        emitIncoming({
          type: 'STROKE_CHUNK',
          senderId: 'peer-remote',
          strokeId: 'remote-big-stroke',
          peerId: 'peer-remote',
          points: [
            { x: 500, y: 80, pressure: 0.8, width: 12 },
            { x: 1200, y: 100, pressure: 0.8, width: 12 },
          ],
        });
      });

      expect(collab.remoteDraftManager.getActiveCount()).toBe(1);
      releaseSpy.mockClear();

      // 2. STROKE_FINISH arrives BEFORE the 40 BINARY_TILE packets land!
      act(() => {
        emitIncoming({
          type: 'STROKE_FINISH',
          senderId: 'peer-remote',
          strokeId: 'remote-big-stroke',
          peerId: 'peer-remote',
          layerId: 'layer-1',
          endPoint: { x: 2400, y: 120, pressure: 0.2, width: 4 },
          expectedTileCount: 40,
        });
      });

      // CRITICAL ZERO-FLICKER ASSERTION: preview MUST remain active until all 40 tiles land!
      expect(collab.remoteDraftManager.getActiveCount()).toBe(1);
      expect(releaseSpy).not.toHaveBeenCalled();

      const tileBytes = makeSolidTileBytes(40, 80, 120, 255);
      const sendTileRange = (startTx: number, count: number, seqBase: number) => {
        act(() => {
          for (let i = 0; i < count; i++) {
            emitIncoming({
              type: 'BINARY_TILE',
              senderId: 'peer-remote',
              seq: seqBase + i,
              layerId: 'layer-1',
              tileX: startTx + i,
              tileY: 0,
              format: 'color-32bit',
              version: seqBase + i,
              data: tileBytes,
            });
          }
        });
        act(() => {
          env.raf.flushNextFrame();
        });
      };

      // 3. Batch 1 (16/40 tiles) lands -> preview MUST still stay visible!
      sendTileRange(0, 16, 1000);
      expect(grid.getLayerTiles('layer-1', 0)).toHaveLength(16);
      expect(collab.remoteDraftManager.getActiveCount()).toBe(1);

      // 4. Batch 2 (32/40 tiles) lands -> preview MUST still stay visible!
      sendTileRange(16, 16, 1016);
      expect(grid.getLayerTiles('layer-1', 0)).toHaveLength(32);
      expect(collab.remoteDraftManager.getActiveCount()).toBe(1);

      // 5. Batch 3 (final 8 -> 40/40 tiles) lands -> grid notifies/presents FIRST, THEN preview disposes!
      orderLog.length = 0;
      sendTileRange(32, 8, 1032);
      expect(grid.getLayerTiles('layer-1', 0)).toHaveLength(40);
      expect(collab.remoteDraftManager.getActiveCount()).toBe(0);
      expect(orderLog).toEqual(['grid.notifyChange', 'draft.release']);
    } finally {
      (globalThis as any).WebSocket = origWs;
    }
  });

  it('safely disposes held remote stroke preview on fallback timeout (1500ms) or peer disconnect mid-commit', async () => {
    vi.spyOn(BrushEngine, 'canUseWebGlForBrush').mockReturnValue(true);
    vi.spyOn(BrushEngine, 'flushGpuDabs').mockReturnValue(true);

    const origWs = (globalThis as any).WebSocket;
    class OpenMockWs {
      static OPEN = 1;
      readyState = 1;
      binaryType = 'arraybuffer';
      bufferedAmount = 0;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: any }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        queueMicrotask(() => this.onopen?.());
      }
      send() {}
      close() {
        this.readyState = 3;
      }
    }
    (globalThis as any).WebSocket = OpenMockWs;

    try {
      let collab!: ReturnType<typeof useCollabSync>;
      const stableLayers = [makeLayer({ id: 'layer-1' })];
      const noop = () => {};

      function CollabHarness() {
        const pushRef = React.useRef(null);
        const undoRef = React.useRef(noop);
        collab = useCollabSync({
          hasOpenDocument: true,
          dimensions: { width: 2048, height: 1024 },
          colorMode: 'color',
          layers: stableLayers,
          activeLayerId: 'layer-1',
          selectedLayerIds: ['layer-1'],
          pushHistoryStepRef: pushRef,
          selectiveUndoRef: undoRef,
          resetZoomAndCenter: noop,
          setLayers: noop,
          setActiveLayerId: noop,
          toggleLock: noop,
          addLayer: () => makeLayer(),
          addRemoteLayer: noop,
          deleteLayer: noop,
          deleteRemoteLayer: noop,
          applyRemoteLayerUpdate: noop,
          applyRemoteLayerTree: noop,
          applyRemoteMaskData: noop,
          deleteSelectedLayers: noop,
          groupSelectedLayers: noop,
          syncRemoteDocument: noop,
          renameLayer: noop,
          toggleVisibility: noop,
          setOpacity: noop,
          clearActiveLayer: noop,
          updateLayerThumbnail: noop,
          showToast: noop,
        });
        return null;
      }

      root = createRoot(env.container as unknown as HTMLElement);
      act(() => {
        root!.render(<CollabHarness />);
      });

      await act(async () => {
        await collab.joinRoom('127.0.0.1', 30303, 'TimeoutRoom', 'Receiver', 'tok');
      });
      expect(collab.isConnected).toBe(true);

      // Case A: Fallback timeout cleans up preview if tiles never arrive
      act(() => {
        emitIncoming({
          type: 'STROKE_START',
          senderId: 'peer-timeout',
          strokeId: 'st-timeout',
          peerId: 'peer-timeout',
          peerName: 'Flaky',
          peerColor: '#f59e0b',
          layerId: 'layer-1',
          tool: 'brush',
          brushSettings: makeTestBrush(),
          startPoint: { x: 10, y: 10, pressure: 0.7, width: 10 },
        });
        emitIncoming({
          type: 'STROKE_FINISH',
          senderId: 'peer-timeout',
          strokeId: 'st-timeout',
          peerId: 'peer-timeout',
          layerId: 'layer-1',
          endPoint: { x: 50, y: 50, pressure: 0.3, width: 6 },
          expectedTileCount: 36,
        });
      });

      expect(collab.remoteDraftManager.getActiveCount()).toBe(1);

      // Still visible before 1500ms timeout
      act(() => {
        vi.advanceTimersByTime(REMOTE_STROKE_COMMIT_FALLBACK_TIMEOUT_MS - 100);
      });
      expect(collab.remoteDraftManager.getActiveCount()).toBe(1);

      // Safely disposed once 1500ms timeout elapses
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(collab.remoteDraftManager.getActiveCount()).toBe(0);

      // Case B: Peer disconnect mid-commit immediately disposes held preview
      act(() => {
        emitIncoming({
          type: 'STROKE_START',
          senderId: 'peer-drop',
          strokeId: 'st-drop',
          peerId: 'peer-drop',
          peerName: 'Dropper',
          peerColor: '#3b82f6',
          layerId: 'layer-1',
          tool: 'brush',
          brushSettings: makeTestBrush(),
          startPoint: { x: 10, y: 10, pressure: 0.7, width: 10 },
        });
        emitIncoming({
          type: 'STROKE_FINISH',
          senderId: 'peer-drop',
          strokeId: 'st-drop',
          peerId: 'peer-drop',
          layerId: 'layer-1',
          endPoint: { x: 90, y: 90, pressure: 0.3, width: 6 },
          expectedTileCount: 40,
        });
      });
      expect(collab.remoteDraftManager.getActiveCount()).toBe(1);

      act(() => {
        emitIncoming({
          type: 'PEER_DISCONNECTED',
          peerId: 'peer-drop',
        });
      });
      expect(collab.remoteDraftManager.getActiveCount()).toBe(0);

      // Direct RemoteStrokeSession unit check: other peer's tiles do not prematurely satisfy handoff
      let completed = false;
      const session = new RemoteStrokeSession({
        strokeId: 'st-unit',
        peerId: 'peer-1',
        layerId: 'layer-1',
        tool: 'brush',
        brushSettings: makeTestBrush(),
        startPoint: { x: 10, y: 10, pressure: 0.7, width: 8 },
        colorMode: 'color',
      });
      session.start(undefined);
      session.beginTileCommitHandoff(2, () => {
        completed = true;
      });
      expect(
        session.notifyTilesPresented(
          [
            { tileKey: '0:0', senderId: 'peer-2' },
            { tileKey: '1:0', senderId: 'peer-2' },
          ],
          false
        )
      ).toBe(false);
      expect(completed).toBe(false);

      expect(
        session.notifyTilesPresented(
          [
            { tileKey: '0:0', senderId: 'peer-1' },
            { tileKey: '1:0', senderId: 'peer-1' },
          ],
          false
        )
      ).toBe(true);
      expect(completed).toBe(true);
      session.dispose(undefined);
    } finally {
      (globalThis as any).WebSocket = origWs;
    }
  });
});

// =========================================================================
// 4. AUTHORITATIVE TILE ORDERING (serverSeq, senderId) & DUMB RELAY
// =========================================================================

describe('4. Authoritative Tile Ordering', () => {
  let env: ReturnType<typeof installDomEnv>;
  let root: Root | null = null;

  beforeEach(() => {
    env = installDomEnv();
    multiplayerService.disconnect();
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
    documentStore.getActiveTileGrid().clearAll();
    env.cleanup();
  });

  it('accepts Peer B with a lower local tile.version when its serverSeq is higher, and tie-breaks equal seq by senderId', () => {
    const grid = documentStore.getActiveTileGrid();

    function Harness() {
      useMultiplayer({
        dimensions: { width: 1024, height: 1024 },
        colorMode: 'color',
        layers: [makeLayer({ id: 'layer-1' })],
        showToast: () => {},
      });
      return null;
    }

    root = createRoot(env.container as unknown as HTMLElement);
    act(() => {
      root!.render(<Harness />);
    });

    const peerAPixels = makeSolidTileBytes(200, 10, 10, 255);
    const peerBPixels = makeSolidTileBytes(10, 200, 10, 255);
    const stalePixels = makeSolidTileBytes(99, 99, 99, 255);
    const peerCPixels = makeSolidTileBytes(10, 10, 220, 255);

    // 1. Peer A updates tile (0,0) with high client-local version=500 at seq=10
    act(() => {
      emitIncoming({
        type: 'BINARY_TILE',
        senderId: 'peer-a',
        seq: 10,
        layerId: 'layer-1',
        tileX: 0,
        tileY: 0,
        format: 'color-32bit',
        version: 500,
        data: peerAPixels,
      });
    });
    act(() => {
      env.raf.flushNextFrame();
    });
    expect(grid.getTile('layer-1', 0, 0, 0)!.data![0]).toBe(200);

    // 2. Peer B updates same tile (0,0) with MUCH LOWER local version=2 at higher seq=11
    // MUST NOT be dropped!
    act(() => {
      emitIncoming({
        type: 'BINARY_TILE',
        senderId: 'peer-b',
        seq: 11,
        layerId: 'layer-1',
        tileX: 0,
        tileY: 0,
        format: 'color-32bit',
        version: 2,
        data: peerBPixels,
      });
    });
    act(() => {
      env.raf.flushNextFrame();
    });
    const afterPeerB = grid.getTile('layer-1', 0, 0, 0)!;
    expect(afterPeerB.data![0]).toBe(10);
    expect(afterPeerB.data![1]).toBe(200);

    // 3. Delayed packet with lower seq=9 (even with huge version=9999) MUST be rejected
    act(() => {
      emitIncoming({
        type: 'BINARY_TILE',
        senderId: 'peer-z',
        seq: 9,
        layerId: 'layer-1',
        tileX: 0,
        tileY: 0,
        format: 'color-32bit',
        version: 9999,
        data: stalePixels,
      });
    });
    act(() => {
      env.raf.flushNextFrame();
    });
    expect(grid.getTile('layer-1', 0, 0, 0)!.data![1]).toBe(200);

    // 4. Tied seq=11: peer-c ('peer-c' > 'peer-b') wins deterministically despite lower version=1
    act(() => {
      emitIncoming({
        type: 'BINARY_TILE',
        senderId: 'peer-c',
        seq: 11,
        layerId: 'layer-1',
        tileX: 0,
        tileY: 0,
        format: 'color-32bit',
        version: 1,
        data: peerCPixels,
      });
    });
    act(() => {
      env.raf.flushNextFrame();
    });
    expect(grid.getTile('layer-1', 0, 0, 0)!.data![2]).toBe(220);

    // Duplicate at same (seq=11, senderId='peer-c') or lower senderId ('peer-a') rejected
    act(() => {
      emitIncoming({
        type: 'BINARY_TILE',
        senderId: 'peer-a',
        seq: 11,
        layerId: 'layer-1',
        tileX: 0,
        tileY: 0,
        format: 'color-32bit',
        version: 99999,
        data: stalePixels,
      });
    });
    act(() => {
      env.raf.flushNextFrame();
    });
    expect(grid.getTile('layer-1', 0, 0, 0)!.data![2]).toBe(220);
  });

  it('in unsequenced dumb-relay mode, compares tile.version strictly per (tileKey, senderId) so Peer B with lower local version is NOT dropped', () => {
    const authMap = new Map();
    const senderVersions = new Map<string, number>();
    const dataA = new Uint8Array([1, 2, 3, 4]);
    const dataB = new Uint8Array([5, 6, 7, 8]);

    // Peer A sends version 80 (no seq) -> accepted
    expect(
      evaluateIncomingTileOrder(
        {
          layerId: 'layer-1',
          tileX: 0,
          tileY: 0,
          version: 80,
          data: dataA,
          senderId: 'peer-a',
        },
        authMap,
        senderVersions
      )
    ).toBe(true);

    // Peer B sends version 1 (no seq) -> MUST be accepted (different sender!)
    expect(
      evaluateIncomingTileOrder(
        {
          layerId: 'layer-1',
          tileX: 0,
          tileY: 0,
          version: 1,
          data: dataB,
          senderId: 'peer-b',
        },
        authMap,
        senderVersions
      )
    ).toBe(true);

    // Peer A sends stale retry version 79 -> rejected (same sender, lower version!)
    expect(
      evaluateIncomingTileOrder(
        {
          layerId: 'layer-1',
          tileX: 0,
          tileY: 0,
          version: 79,
          data: dataA,
          senderId: 'peer-a',
        },
        authMap,
        senderVersions
      )
    ).toBe(false);

    // Peer A sends newer version 81 -> accepted
    expect(
      evaluateIncomingTileOrder(
        {
          layerId: 'layer-1',
          tileX: 0,
          tileY: 0,
          version: 81,
          data: dataA,
          senderId: 'peer-a',
        },
        authMap,
        senderVersions
      )
    ).toBe(true);
  });
});
