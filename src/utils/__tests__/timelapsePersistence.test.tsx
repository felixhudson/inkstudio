import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unzipSync, zipSync } from 'fflate';
import { LayerItem } from '../../types/editor';
import { SparseTileGrid } from '../tileEngine';
import { ViewportCompositor } from '../compositor';
import {
  globalTimelapseManager,
  packTimelapseFrameBatch,
  TimelapseRecorderManager,
} from '../timelapseEngine';
import {
  parseInkProject,
  serializeDocument,
  serializeInkProject,
} from '../saveManager';
import { openFile } from '../imageLoader';
import {
  useDocumentLifecycle,
  UseDocumentLifecycleParams,
} from '../../components/DocumentLifecycleManager';
import {
  uiStoreActions,
  useDocumentStore,
} from '../../stores';

// Mock @tauri-apps/api/core so we can test Tauri scratch-disk batch offload/restore/save
const mockTauriInvoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockTauriInvoke(...args),
}));

vi.mock('../recentDocumentsManager', () => ({
  saveRecentDocument: vi.fn().mockResolvedValue(undefined),
}));

function makeBaseLayer(): LayerItem {
  return {
    id: 'layer-1',
    name: 'Artwork',
    type: 'raster',
    visible: true,
    opacity: 1,
    blendMode: 'normal',
    locked: false,
    parentId: null,
  };
}

function makeFakeWebpBytes(tag: number, len = 32): Uint8Array {
  const bytes = new Uint8Array(len);
  // RIFF....WEBP header bytes followed by deterministic payload
  bytes[0] = 0x52;
  bytes[1] = 0x49;
  bytes[2] = 0x46;
  bytes[3] = 0x46;
  bytes[8] = 0x57;
  bytes[9] = 0x45;
  bytes[10] = 0x42;
  bytes[11] = 0x50;
  for (let i = 12; i < len; i++) {
    bytes[i] = (tag * 31 + i) & 0xff;
  }
  return bytes;
}

function stubCanvasForCapture(payloadQueue: Uint8Array[]) {
  let callIndex = 0;
  vi.spyOn(ViewportCompositor, 'renderLowResPreview').mockImplementation(() => {});
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      if (tag !== 'canvas') return {};
      return {
        width: 0,
        height: 0,
        getContext: () => ({
          fillStyle: '',
          fillRect: () => {},
          drawImage: () => {},
        }),
        toBlob: (cb: (b: Blob | null) => void, mime?: string) => {
          if (mime === 'image/png') {
            cb(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }));
            return;
          }
          const next = payloadQueue[callIndex++] ?? makeFakeWebpBytes(callIndex);
          cb(new Blob([next as BlobPart], { type: mime || 'image/webp' }));
        },
      };
    },
  });
}

// Minimal DOM shim for mounting useDocumentLifecycle hook
class MiniNode {
  public parentNode: MiniEl | null = null;
  constructor(
    public nodeType: number,
    public nodeName: string,
    public ownerDocument: MiniDoc
  ) {}
}

class MiniEl extends EventTarget {
  public nodeType = 1;
  public nodeName: string;
  public tagName: string;
  public namespaceURI = 'http://www.w3.org/1999/xhtml';
  public parentNode: MiniEl | null = null;
  public childNodes: Array<MiniEl | MiniNode> = [];
  public style: Record<string, string> = {};
  constructor(tag: string, public ownerDocument: MiniDoc) {
    super();
    this.nodeName = tag.toUpperCase();
    this.tagName = tag.toUpperCase();
  }
  appendChild<T extends MiniEl | MiniNode>(child: T): T {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  removeChild<T extends MiniEl | MiniNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
}

class MiniDoc extends EventTarget {
  public nodeType = 9;
  public defaultView: unknown = globalThis;
  public documentElement: MiniEl;
  public body: MiniEl;
  constructor() {
    super();
    this.documentElement = new MiniEl('html', this);
    this.body = new MiniEl('body', this);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag: string): MiniEl {
    return new MiniEl(tag, this);
  }
  createTextNode(): MiniNode {
    return new MiniNode(3, '#text', this);
  }
  createComment(): MiniNode {
    return new MiniNode(8, '#comment', this);
  }
}

describe('.ink Attached Time-lapse Persistence & Auto-Resume', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mockTauriInvoke.mockReset();
    if (typeof window !== 'undefined') {
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    }
  });

  it('saves recorded timelapse frames into .ink, resumes automatically after exit/reopen, and continues appending across multiple sessions', async () => {
    const f0 = makeFakeWebpBytes(1, 40);
    const f1 = makeFakeWebpBytes(2, 48);
    const f2 = makeFakeWebpBytes(3, 52);
    const f3 = makeFakeWebpBytes(4, 60);
    const f4 = makeFakeWebpBytes(5, 64);
    stubCanvasForCapture([f0, f1, f2, f3, f4]);

    const grid = new SparseTileGrid();
    grid.fillLayerSolidWhite('layer-1', 512, 512, 'color-32bit');
    const layers = [makeBaseLayer()];
    const dims = { width: 512, height: 512, dpi: 300 };

    // --- Session 1: draw for 2 hours with time-lapse enabled, then save .ink and exit ---
    const session1Manager = new TimelapseRecorderManager({ minIntervalMs: 0 });
    session1Manager.setRecording('doc-session-1', true);
    expect(await session1Manager.captureKeyframe('doc-session-1', layers, dims, grid, true)).toBe(true);
    expect(await session1Manager.captureKeyframe('doc-session-1', layers, dims, grid, true)).toBe(true);
    expect(await session1Manager.captureKeyframe('doc-session-1', layers, dims, grid, true)).toBe(true);
    expect(session1Manager.getStats('doc-session-1').frameCount).toBe(3);

    const saved1 = await serializeInkProject(
      {
        name: 'Illustration',
        dimensions: dims,
        colorMode: 'color',
        layers,
        tileGrid: grid,
        getEffectiveOpacity: (l) => l.opacity,
        isLayerEffectivelyVisible: (l) => l.visible,
        timelapseFrameProvider: session1Manager.createPersistenceProvider('doc-session-1'),
      },
      grid
    );

    // Verify ZIP entries contain the stored keyframes
    const entries1 = unzipSync(saved1.bytes);
    expect(entries1['timelapse/frame_000000.webp']).toBeDefined();
    expect(entries1['timelapse/frame_000001.webp']).toBeDefined();
    expect(entries1['timelapse/frame_000002.webp']).toBeDefined();
    expect(saved1.manifest.timelapse?.enabled).toBe(true);
    expect(saved1.manifest.timelapse?.frameCount).toBe(3);
    expect(saved1.manifest.timelapse?.frames).toHaveLength(3);

    // --- Simulate app exit & relaunch: brand new manager with empty state ---
    const session2Manager = new TimelapseRecorderManager({ minIntervalMs: 0 });
    const reopenedFile1 = new File([saved1.bytes as BlobPart], 'Illustration.ink', {
      type: 'application/octet-stream',
    });
    const loaded1 = await openFile(reopenedFile1);
    expect(loaded1.timelapse?.enabled).toBe(true);
    expect(loaded1.timelapse?.frameCount).toBe(3);
    expect(loaded1.timelapseFrames).toHaveLength(3);

    const restored1 = await session2Manager.restoreSession(
      'doc-session-2',
      loaded1.timelapse,
      loaded1.timelapseFrames
    );
    expect(restored1).toEqual({ enabled: true, frameCount: 3 });
    expect(session2Manager.isRecording('doc-session-2')).toBe(true);
    expect(session2Manager.getStats('doc-session-2').frameCount).toBe(3);

    // Verify byte-for-byte fidelity of all 3 restored frames
    const frames2 = session2Manager.getFrames('doc-session-2');
    expect(Array.from((await session2Manager.loadFrameBytes('doc-session-2', frames2[0]))!)).toEqual(
      Array.from(f0)
    );
    expect(Array.from((await session2Manager.loadFrameBytes('doc-session-2', frames2[1]))!)).toEqual(
      Array.from(f1)
    );
    expect(Array.from((await session2Manager.loadFrameBytes('doc-session-2', frames2[2]))!)).toEqual(
      Array.from(f2)
    );

    // --- Session 2: draw 2 more strokes (automatically appends frames 3 & 4) ---
    expect(await session2Manager.captureKeyframe('doc-session-2', layers, dims, grid, true)).toBe(true);
    expect(await session2Manager.captureKeyframe('doc-session-2', layers, dims, grid, true)).toBe(true);
    expect(session2Manager.getStats('doc-session-2').frameCount).toBe(5);
    expect(session2Manager.getFrames('doc-session-2').map((f) => f.index)).toEqual([0, 1, 2, 3, 4]);

    // Save again via serializeDocument('.ink')
    const saved2Res = await serializeDocument(
      {
        name: 'Illustration',
        dimensions: dims,
        colorMode: 'color',
        layers,
        tileGrid: grid,
        getEffectiveOpacity: (l) => l.opacity,
        isLayerEffectivelyVisible: (l) => l.visible,
        timelapseFrameProvider: session2Manager.createPersistenceProvider('doc-session-2'),
      },
      '.ink'
    );
    const saved2Buf = await (saved2Res.data as Blob).arrayBuffer();

    // --- Session 3: relaunch again and verify all 5 frames survive intact ---
    const session3Manager = new TimelapseRecorderManager({ minIntervalMs: 0 });
    const loaded2 = await openFile(
      new File([saved2Buf], 'Illustration.ink', { type: 'application/octet-stream' })
    );
    const restored2 = await session3Manager.restoreSession(
      'doc-session-3',
      loaded2.timelapse,
      loaded2.timelapseFrames
    );
    expect(restored2).toEqual({ enabled: true, frameCount: 5 });
    expect(session3Manager.isRecording('doc-session-3')).toBe(true);

    const frames3 = session3Manager.getFrames('doc-session-3');
    const allExpected = [f0, f1, f2, f3, f4];
    for (let i = 0; i < allExpected.length; i++) {
      const restoredBytes = await session3Manager.loadFrameBytes('doc-session-3', frames3[i]);
      expect(Array.from(restoredBytes!)).toEqual(Array.from(allExpected[i]));
    }
  });

  it('preserves recorded frames when paused before saving and keeps recording paused on reopen', async () => {
    const f0 = makeFakeWebpBytes(10, 36);
    const f1 = makeFakeWebpBytes(11, 36);
    stubCanvasForCapture([f0, f1]);

    const grid = new SparseTileGrid();
    grid.fillLayerSolidWhite('layer-1', 256, 256, 'color-32bit');
    const layers = [makeBaseLayer()];
    const dims = { width: 256, height: 256, dpi: 300 };

    const mgr1 = new TimelapseRecorderManager({ minIntervalMs: 0 });
    mgr1.setRecording('doc-paused', true);
    await mgr1.captureKeyframe('doc-paused', layers, dims, grid, true);
    await mgr1.captureKeyframe('doc-paused', layers, dims, grid, true);
    mgr1.setRecording('doc-paused', false); // Pause before saving

    const saved = await serializeInkProject(
      {
        name: 'PausedArt',
        dimensions: dims,
        colorMode: 'color',
        layers,
        tileGrid: grid,
        getEffectiveOpacity: () => 1,
        isLayerEffectivelyVisible: () => true,
        timelapseFrameProvider: mgr1.createPersistenceProvider('doc-paused'),
      },
      grid
    );

    const parsed = await parseInkProject(saved.bytes);
    expect(parsed.timelapse?.enabled).toBe(false);
    expect(parsed.timelapse?.frameCount).toBe(2);
    expect(parsed.timelapseFrames).toHaveLength(2);

    const mgr2 = new TimelapseRecorderManager({ minIntervalMs: 0 });
    const restored = await mgr2.restoreSession('doc-reopen', parsed.timelapse, parsed.timelapseFrames);
    expect(restored).toEqual({ enabled: false, frameCount: 2 });
    expect(mgr2.isRecording('doc-reopen')).toBe(false);
    expect(mgr2.getStats('doc-reopen').frameCount).toBe(2);
  });

  it('offloads frames to Tauri scratch disk on restore, reads them back on save, and recovers after crash', async () => {
    const f0 = makeFakeWebpBytes(21, 44);
    const f1 = makeFakeWebpBytes(22, 46);
    const f2 = makeFakeWebpBytes(23, 50);
    stubCanvasForCapture([f0, f1, f2]);

    // Simulate Tauri runtime + scratch disk store
    (globalThis as unknown as Record<string, unknown>).window = {
      __TAURI_INTERNALS__: {},
    };
    const diskStore = new Map<string, Map<string, Uint8Array>>();

    const unpackBatchJs = (raw: Uint8Array) => {
      const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      const count = view.getUint32(0, true);
      let offset = 4;
      const out: Array<{ index: number; ext: string; bytes: Uint8Array }> = [];
      for (let i = 0; i < count; i++) {
        const index = view.getUint32(offset, true);
        const extCode = raw[offset + 4];
        const ext = extCode === 1 ? 'jpg' : 'webp';
        const len = view.getUint32(offset + 5, true);
        offset += 9;
        out.push({ index, ext, bytes: raw.slice(offset, offset + len) });
        offset += len;
      }
      return out;
    };

    mockTauriInvoke.mockImplementation(
      async (cmd: string, bodyOrArgs: unknown, opts?: { headers?: Record<string, string> }) => {
        if (cmd === 'timelapse_write_frame') {
          const sid = decodeURIComponent(opts?.headers?.['x-session-id'] || '');
          const idx = Number(opts?.headers?.['x-frame-index'] || '0');
          const ext = opts?.headers?.['x-ext'] || 'webp';
          if (!diskStore.has(sid)) diskStore.set(sid, new Map());
          const bytes =
            bodyOrArgs instanceof ArrayBuffer
              ? new Uint8Array(bodyOrArgs.slice(0))
              : new Uint8Array(bodyOrArgs as Uint8Array);
          diskStore.get(sid)!.set(`${idx}.${ext}`, bytes);
          return undefined;
        }
        if (cmd === 'timelapse_write_frames_batch') {
          const sid = decodeURIComponent(opts?.headers?.['x-session-id'] || '');
          if (!diskStore.has(sid)) diskStore.set(sid, new Map());
          const entries = unpackBatchJs(bodyOrArgs as Uint8Array);
          for (const e of entries) {
            diskStore.get(sid)!.set(`${e.index}.${e.ext}`, e.bytes);
          }
          return entries.length;
        }
        if (cmd === 'timelapse_read_frame') {
          const sid = decodeURIComponent(opts?.headers?.['x-session-id'] || '');
          const idx = Number(opts?.headers?.['x-frame-index'] || '0');
          const ext = opts?.headers?.['x-ext'] || 'webp';
          const bytes = diskStore.get(sid)?.get(`${idx}.${ext}`);
          if (!bytes) throw new Error('Frame not found');
          return bytes.slice().buffer;
        }
        if (cmd === 'timelapse_clear') {
          const sid = (bodyOrArgs as { sessionId: string }).sessionId;
          diskStore.delete(sid);
          return undefined;
        }
        if (cmd === 'timelapse_list_frames') {
          const sid = (bodyOrArgs as { sessionId: string }).sessionId;
          const sessionMap = diskStore.get(sid);
          if (!sessionMap) return [];
          return Array.from(sessionMap.keys())
            .map((k): [number, string] => {
              const [idxStr, ext] = k.split('.');
              return [Number(idxStr), ext];
            })
            .sort((a, b) => a[0] - b[0]);
        }
        return undefined;
      }
    );

    const grid = new SparseTileGrid();
    grid.fillLayerSolidWhite('layer-1', 512, 512, 'color-32bit');
    const layers = [makeBaseLayer()];
    const dims = { width: 512, height: 512, dpi: 300 };

    // Session 1: capture 2 frames -> offloaded to scratch disk (0 RAM)
    const mgr1 = new TimelapseRecorderManager({ minIntervalMs: 0 });
    mgr1.setRecording('tauri-doc-1', true);
    await mgr1.captureKeyframe('tauri-doc-1', layers, dims, grid, true);
    await mgr1.captureKeyframe('tauri-doc-1', layers, dims, grid, true);
    expect(mgr1.getStats('tauri-doc-1')).toMatchObject({
      enabled: true,
      frameCount: 2,
      diskFrames: 2,
      memoryBytes: 0,
    });

    // Save .ink -> streams frames back from scratch disk into ZIP
    const saved = await serializeInkProject(
      {
        name: 'DesktopArt',
        dimensions: dims,
        colorMode: 'color',
        layers,
        tileGrid: grid,
        getEffectiveOpacity: () => 1,
        isLayerEffectivelyVisible: () => true,
        timelapseFrameProvider: mgr1.createPersistenceProvider('tauri-doc-1'),
      },
      grid
    );

    // Clean exit deletes scratch disk dir
    await mgr1.removeSession('tauri-doc-1');
    expect(diskStore.has('tauri-doc-1')).toBe(false);

    // Session 2: open .ink -> batch-offloads to scratch disk with 0 RAM usage
    const parsed = await parseInkProject(saved.bytes);
    const mgr2 = new TimelapseRecorderManager({ minIntervalMs: 0 });
    const restored = await mgr2.restoreSession('tauri-doc-2', parsed.timelapse, parsed.timelapseFrames);
    expect(restored).toEqual({ enabled: true, frameCount: 2 });
    expect(mgr2.getStats('tauri-doc-2')).toMatchObject({
      enabled: true,
      frameCount: 2,
      diskFrames: 2,
      memoryBytes: 0,
    });
    expect(mockTauriInvoke).toHaveBeenCalledWith(
      'timelapse_write_frames_batch',
      expect.any(Uint8Array),
      expect.objectContaining({ headers: { 'x-session-id': 'tauri-doc-2' } })
    );

    // Capture 3rd frame on resumed session
    await mgr2.captureKeyframe('tauri-doc-2', layers, dims, grid, true);
    expect(mgr2.getStats('tauri-doc-2').frameCount).toBe(3);

    // Simulate crash (scratch disk files remain intact, in-memory state lost)
    const recoveryMeta = mgr2.getRecoveryMetadata('tauri-doc-2');
    expect(recoveryMeta?.enabled).toBe(true);
    expect(recoveryMeta?.frameCount).toBe(3);

    const crashRecoveredMgr = new TimelapseRecorderManager({ minIntervalMs: 0 });
    const recovered = await crashRecoveredMgr.restoreFromScratchDisk(
      'tauri-doc-2',
      recoveryMeta,
      dims
    );
    expect(recovered).toEqual({ enabled: true, frameCount: 3 });
    expect(crashRecoveredMgr.isRecording('tauri-doc-2')).toBe(true);
    const recoveredFrames = crashRecoveredMgr.getFrames('tauri-doc-2');
    expect(
      Array.from((await crashRecoveredMgr.loadFrameBytes('tauri-doc-2', recoveredFrames[2]))!)
    ).toEqual(Array.from(f2));
  });

  it('handles legacy metadata-only .ink files, rejects unsafe timelapse paths, and packs binary batches accurately', async () => {
    // 1. Legacy .ink file with timelapse metadata only (no embedded frames)
    const legacyManifest = {
      format: 'ink-v2',
      app: 'Ink Studio',
      version: '2.0',
      tileSize: 256,
      name: 'LegacyTL',
      dimensions: { width: 512, height: 512, dpi: 300 },
      colorMode: 'color',
      layers: [makeBaseLayer()],
      layerFormats: {},
      layerTileKeys: {},
      masksMeta: {},
      timelapse: { enabled: true, frameCount: 42 },
      preview: null,
      savedAt: Date.now(),
    };
    const legacyZip = zipSync({
      'manifest.json': new TextEncoder().encode(JSON.stringify(legacyManifest)),
    });
    const parsedLegacy = await parseInkProject(legacyZip);
    expect(parsedLegacy.timelapse).toEqual({ enabled: true, frameCount: 42 });
    expect(parsedLegacy.timelapseFrames).toBeUndefined();

    const mgr = new TimelapseRecorderManager();
    const res = await mgr.restoreSession('legacy-doc', parsedLegacy.timelapse, parsedLegacy.timelapseFrames);
    expect(res).toEqual({ enabled: true, frameCount: 0 });
    expect(mgr.isRecording('legacy-doc')).toBe(true);

    // 2. Rejects unsafe timelapse frame path in manifest
    const evilZip = zipSync({
      'manifest.json': new TextEncoder().encode(
        JSON.stringify({
          ...legacyManifest,
          timelapse: {
            enabled: true,
            frameCount: 1,
            frames: [
              {
                index: 0,
                path: '../escape.webp',
                timestamp: 1,
                width: 100,
                height: 100,
                mimeType: 'image/webp',
                bytes: 4,
              },
            ],
          },
        })
      ),
    });
    await expect(parseInkProject(evilZip)).rejects.toThrow(/Unsafe time-lapse frame path/);

    // 3. Binary batch packer format check
    const packed = packTimelapseFrameBatch([
      { index: 7, ext: 'webp', bytes: new Uint8Array([1, 2, 3]) },
      { index: 8, ext: 'jpg', bytes: new Uint8Array([9, 8]) },
    ]);
    const dv = new DataView(packed.buffer);
    expect(dv.getUint32(0, true)).toBe(2);
    expect(dv.getUint32(4, true)).toBe(7);
    expect(packed[8]).toBe(0); // webp
    expect(dv.getUint32(9, true)).toBe(3);
    expect(Array.from(packed.subarray(13, 16))).toEqual([1, 2, 3]);
    expect(dv.getUint32(16, true)).toBe(8);
    expect(packed[20]).toBe(1); // jpg
    expect(dv.getUint32(21, true)).toBe(2);
    expect(Array.from(packed.subarray(25, 27))).toEqual([9, 8]);
  });
});

describe('DocumentLifecycleManager Time-lapse Open & Close Integration', () => {
  let root: Root | null = null;
  let container: MiniEl | null = null;
  let hookApi: ReturnType<typeof useDocumentLifecycle> | null = null;
  let prevDoc: unknown;
  let prevWin: unknown;
  let prevAct: unknown;

  beforeEach(() => {
    prevDoc = (globalThis as Record<string, unknown>).document;
    prevWin = (globalThis as Record<string, unknown>).window;
    prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const miniDoc = new MiniDoc();
    (globalThis as Record<string, unknown>).document = miniDoc;
    (globalThis as Record<string, unknown>).window = globalThis;
    (globalThis as Record<string, unknown>).HTMLElement = MiniEl;
    (globalThis as Record<string, unknown>).HTMLIFrameElement = class HTMLIFrameElement {};
    (globalThis as Record<string, unknown>).Element = MiniEl;
    (globalThis as Record<string, unknown>).Node = MiniNode;

    container = miniDoc.createElement('div');
    miniDoc.body.appendChild(container);
    root = createRoot(container as unknown as HTMLElement);

    useDocumentStore.reset();
    uiStoreActions.setAppView('home');
    hookApi = null;
  });

  afterEach(async () => {
    const activeId = useDocumentStore.getState().activeDocumentId;
    if (activeId) {
      await globalTimelapseManager.removeSession(activeId);
    }
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    root = null;
    container = null;
    (globalThis as Record<string, unknown>).document = prevDoc;
    (globalThis as Record<string, unknown>).window = prevWin;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
  });

  it('automatically resumes embedded timelapse on handleProcessFile(.ink) and cleans up on handleCloseDocument', async () => {
    const baseLayer = makeBaseLayer();
    const grid = new SparseTileGrid();
    grid.fillLayerSolidWhite('layer-1', 256, 256, 'color-32bit');

    const f0 = makeFakeWebpBytes(51, 32);
    const f1 = makeFakeWebpBytes(52, 32);

    const saved = await serializeInkProject(
      {
        name: 'AttachedTL',
        dimensions: { width: 256, height: 256, dpi: 300 },
        colorMode: 'color',
        layers: [baseLayer],
        tileGrid: grid,
        getEffectiveOpacity: () => 1,
        isLayerEffectivelyVisible: () => true,
        timelapse: { enabled: true, frameCount: 2 },
        timelapseFrames: [
          { index: 0, timestamp: 1000, width: 256, height: 256, mimeType: 'image/webp', bytes: f0 },
          { index: 1, timestamp: 2000, width: 256, height: 256, mimeType: 'image/webp', bytes: f1 },
        ],
      },
      grid
    );

    const showToast = vi.fn();
    const params: UseDocumentLifecycleParams = {
      layers: [baseLayer],
      activeLayer: baseLayer,
      activeLayerId: 'layer-1',
      getEffectiveOpacity: () => 1,
      isLayerEffectivelyVisible: () => true,
      setActiveLayerId: vi.fn(),
      resetToNewCanvas: vi.fn(() => ({ layers: [baseLayer], activeLayerId: 'layer-1' })),
      setDefaultToneFrequency: vi.fn(),
      clearDocument: vi.fn(),
      loadDocument: vi.fn(),
      switchDocumentSession: vi.fn(),
      resizeCanvas: vi.fn(),
      copyLayer: vi.fn(() => null),
      pasteLayer: vi.fn(async () => ({ success: false })),
      deleteLayer: vi.fn(),
      pasteLayerFromFile: vi.fn(async () => 'Pasted'),
      resetZoomAndCenter: vi.fn(),
      resetHistory: vi.fn(),
      pushHistoryStep: vi.fn(),
      showToast,
    };

    function Harness() {
      hookApi = useDocumentLifecycle(params);
      return null;
    }
    act(() => {
      root!.render(React.createElement(Harness));
    });

    const inkFile = new File([saved.bytes as BlobPart], 'AttachedTL.ink', {
      type: 'application/octet-stream',
    });

    await act(async () => {
      await hookApi!.handleProcessFile(inkFile);
    });

    const openedId = useDocumentStore.getState().activeDocumentId;
    expect(openedId).toBeTruthy();
    expect(globalTimelapseManager.isRecording(openedId)).toBe(true);
    expect(globalTimelapseManager.getStats(openedId).frameCount).toBe(2);
    expect(showToast).toHaveBeenCalledWith(
      'Opened AttachedTL.ink — time-lapse resumed (2 frames)'
    );

    const restoredFrames = globalTimelapseManager.getFrames(openedId!);
    expect(
      Array.from((await globalTimelapseManager.loadFrameBytes(openedId!, restoredFrames[0]))!)
    ).toEqual(Array.from(f0));
    expect(
      Array.from((await globalTimelapseManager.loadFrameBytes(openedId!, restoredFrames[1]))!)
    ).toEqual(Array.from(f1));

    // Closing the document removes its time-lapse session cleanly
    await act(async () => {
      hookApi!.handleCloseDocument(openedId!);
    });
    expect(globalTimelapseManager.isRecording(openedId)).toBe(false);
    expect(globalTimelapseManager.getStats(openedId).frameCount).toBe(0);
  });
});
