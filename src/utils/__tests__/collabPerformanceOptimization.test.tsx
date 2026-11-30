import React, { Profiler, act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CODE_CURSOR_MOVE,
  CODE_STROKE_FINISH,
  CODE_STROKE_START,
  multiplayerService,
} from '../../services/multiplayerService';
import { useMultiplayer } from '../../hooks/useMultiplayer';
import {
  RemotePeerCursorsOverlay,
  stepExponentialCursorSmoothing,
} from '../../components/canvasArea/RemotePeerCursorsOverlay';
import { CanvasArtboardOverlays } from '../../components/canvasArea/CanvasArtboardOverlays';
import {
  MAX_REMOTE_DRAFT_DIM,
  RemoteDraftCanvasElement,
  RemoteDraftCanvasManager,
  computeRemoteDraftSurfaceSpec,
  shouldReconfigureRemoteDraftSurface,
} from '../../engine/RemoteDraftCanvasManager';
import { RemoteStrokeSession } from '../../engine/RemoteStrokeRenderer';
import * as BrushEngine from '../../engine/BrushEngine';
import { createPeerCursorStore } from '../peerCursorStore';
import type { BrushSettings, CanvasDimensions, Point } from '../../types/editor';
import type { CollabPeer, MultiplayerMessage } from '../../types/multiplayer';
import type { CanvasAreaProps } from '../../components/canvasArea/types';

// --- Lightweight DOM + Canvas2D + rAF shim for Node Vitest environment ---

class MockCanvas2DContext {
  public clearRectCalls: Array<[number, number, number, number]> = [];
  public setTransformCalls: Array<[number, number, number, number, number, number]> = [];
  public resetTransformCount = 0;
  public saveCount = 0;
  public restoreCount = 0;
  public clipCount = 0;
  public fillStyle: string | CanvasGradient | CanvasPattern = '#000000';
  public strokeStyle: string | CanvasGradient | CanvasPattern = '#000000';
  public globalAlpha = 1;
  public globalCompositeOperation: GlobalCompositeOperation = 'source-over';
  public imageSmoothingEnabled = true;

  constructor(public readonly canvas: MockElement) {}

  save() {
    this.saveCount++;
  }
  restore() {
    this.restoreCount++;
  }
  resetTransform() {
    this.resetTransformCount++;
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.setTransformCalls.push([a, b, c, d, e, f]);
  }
  clearRect(x: number, y: number, w: number, h: number) {
    this.clearRectCalls.push([x, y, w, h]);
  }
  beginPath() {}
  rect(_x: number, _y: number, _w: number, _h: number) {}
  clip() {
    this.clipCount++;
  }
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
  public className = '';
  public width = 0;
  public height = 0;
  public clientWidth = 1200;
  public clientHeight = 900;
  public attributes = new Map<string, string>();
  public mockCtx2d: MockCanvas2DContext | null = null;

  constructor(
    tag: string,
    public ownerDocument: MockDocument
  ) {
    super();
    this.nodeName = tag.toUpperCase();
    this.tagName = this.nodeName;
  }

  get firstChild() {
    return this.childNodes[0] ?? null;
  }

  getContext(type: string) {
    if (type !== '2d') return null;
    if (!this.mockCtx2d) {
      this.mockCtx2d = new MockCanvas2DContext(this);
    }
    return this.mockCtx2d;
  }

  appendChild<T extends MockElement | MockTextNode>(child: T): T {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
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
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    const idx = ref ? this.childNodes.indexOf(ref) : -1;
    if (idx >= 0) this.childNodes.splice(idx, 0, child);
    else this.childNodes.push(child);
    return child;
  }

  setAttribute(k: string, v: string) {
    this.attributes.set(k, String(v));
  }

  removeAttribute(k: string) {
    this.attributes.delete(k);
  }

  getAttribute(k: string): string | null {
    return this.attributes.has(k) ? this.attributes.get(k)! : null;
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
  createElementNS(_ns: string, tag: string): MockElement {
    return new MockElement(tag, this);
  }
  createTextNode(text: string): MockTextNode {
    return new MockTextNode(text, this);
  }
  createComment(): MockTextNode {
    return new MockTextNode('', this);
  }
}

function findAll(root: MockElement, pred: (el: MockElement) => boolean): MockElement[] {
  const out: MockElement[] = [];
  const walk = (node: MockElement | MockTextNode) => {
    if (node instanceof MockElement) {
      if (pred(node)) out.push(node);
      for (const child of node.childNodes) walk(child);
    }
  };
  walk(root);
  return out;
}

function findByTestId(root: MockElement, id: string): MockElement | undefined {
  return findAll(root, (el) => el.getAttribute('data-testid') === id)[0];
}

interface RafController {
  flushNextFrame: (dtMs?: number) => number;
  flushAllFrames: (maxFrames?: number) => number;
  pendingCount: () => number;
  scheduledTotal: () => number;
}

function installTestDomEnv(): {
  doc: MockDocument;
  container: MockElement;
  raf: RafController;
  cleanup: () => void;
} {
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
  win.innerWidth = 1440;
  win.innerHeight = 900;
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
    flushNextFrame: (dtMs = 16.67) => {
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      nowTs += dtMs;
      for (const [, cb] of entries) {
        cb(nowTs);
      }
      return entries.length;
    },
    flushAllFrames: (maxFrames = 120) => {
      let count = 0;
      while (rafQueue.size > 0 && count < maxFrames) {
        raf.flushNextFrame(16.67);
        count++;
      }
      return count;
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

  return { doc, container, raf, cleanup };
}

function makeTestBrush(overrides?: Partial<BrushSettings>): BrushSettings {
  return {
    preset: 'g-pen',
    brushName: 'G-Pen',
    size: 16,
    minSizeFactor: 0.1,
    color: '#112233',
    opacity: 0.85,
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

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

// =========================================================================
// 1. ZERO-RERENDER PEER CURSOR KINEMATICS & OUTGOING CURSOR SUPPRESSION
// =========================================================================

describe('1. Zero-Rerender Peer Cursor Kinematics', () => {
  let env: ReturnType<typeof installTestDomEnv>;
  let root: Root | null = null;

  beforeEach(() => {
    env = installTestDomEnv();
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    env.cleanup();
  });

  it('causes 0 React re-renders across a burst of 100 CURSOR_MOVE messages while updating translate3d in a single rAF loop', () => {
    let parentRenderCount = 0;
    let peerListRenderCount = 0;
    let overlayWrapperRenderCount = 0;
    let profilerCommitCount = 0;
    let flipXState = false;
    let flipYState = false;
    let setFlipExternal: ((fx: boolean, fy: boolean) => void) | null = null;

    const MemoPeerList = React.memo(function MemoPeerList({ peers }: { peers: CollabPeer[] }) {
      peerListRenderCount++;
      return (
        <div data-testid="peer-list">
          {peers.map((p) => (
            <span key={String(p.id)}>{p.name}</span>
          ))}
        </div>
      );
    });

    function CollabParentHarness() {
      parentRenderCount++;
      const [flips, setFlips] = React.useState({ x: false, y: false });
      setFlipExternal = (x, y) => {
        flipXState = x;
        flipYState = y;
        setFlips({ x, y });
      };
      const mp = useMultiplayer({
        dimensions: { width: 2000, height: 1500 },
        colorMode: 'color',
        layers: [],
        showToast: () => {},
      });
      overlayWrapperRenderCount++;

      return (
        <div>
          <MemoPeerList peers={mp.peers} />
          <RemotePeerCursorsOverlay
            peers={mp.peers}
            peerCursorStore={mp.peerCursorStore}
            liveFlipX={flips.x}
            liveFlipY={flips.y}
          />
        </div>
      );
    }

    root = createRoot(env.container as unknown as HTMLElement);
    act(() => {
      root!.render(
        <Profiler
          id="CollabParent"
          onRender={() => {
            profilerCommitCount++;
          }}
        >
          <CollabParentHarness />
        </Profiler>
      );
    });

    const emitIncoming = (msg: MultiplayerMessage) => {
      (multiplayerService as unknown as { notifyHandlers: (m: MultiplayerMessage) => void }).notifyHandlers(
        msg
      );
    };

    // Peer joins (low-frequency roster change -> 1 expected React commit)
    act(() => {
      emitIncoming({
        type: 'PEER_JOINED',
        senderId: 'peer-alice',
        peer: {
          id: 'peer-alice',
          name: 'Alice',
          color: '#f43f5e',
          role: 'editor',
        },
      });
    });

    const cursorEl = findByTestId(env.container, 'peer-cursor-peer-alice')!;
    const pillEl = findByTestId(env.container, 'peer-cursor-pill-peer-alice')!;
    const dotEl = findByTestId(env.container, 'peer-cursor-drawing-dot-peer-alice')!;
    expect(cursorEl).toBeDefined();
    expect(pillEl).toBeDefined();
    expect(dotEl).toBeDefined();

    // Reset all render counters before firing the 100-packet CURSOR_MOVE storm
    parentRenderCount = 0;
    peerListRenderCount = 0;
    overlayWrapperRenderCount = 0;
    profilerCommitCount = 0;

    act(() => {
      for (let i = 0; i < 100; i++) {
        emitIncoming({
          type: 'CURSOR_MOVE',
          senderId: 'peer-alice',
          peerId: 'peer-alice',
          x: 100 + i * 5,
          y: 80 + i * 3,
          isDrawing: i >= 50,
          tool: 'brush',
        });
      }
    });

    // CRITICAL ACCEPTANCE CHECK: 100 CURSOR_MOVE packets -> ZERO React re-renders!
    expect(parentRenderCount).toBe(0);
    expect(peerListRenderCount).toBe(0);
    expect(overlayWrapperRenderCount).toBe(0);
    expect(profilerCommitCount).toBe(0);

    // At most 1 rAF scheduled for the entire burst (no per-packet rAF spam)
    expect(env.raf.pendingCount()).toBe(1);
    // Drawing dot updated immediately via DOM without React re-render
    expect(dotEl.style.display).toBe('');
    // Never uses layout-triggering left/top positioning for cursor coords
    expect(cursorEl.style.left).toBeUndefined();
    expect(cursorEl.style.top).toBeUndefined();

    // Step 1 frame -> smoothly interpolates part-way from (100, 80) toward final target (595, 377)
    env.raf.flushNextFrame(16.67);
    const matchMid = cursorEl.style.transform.match(/translate3d\(([-\d.]+)px, ([-\d.]+)px, 0\)/);
    expect(matchMid).not.toBeNull();
    const midX = parseFloat(matchMid![1]);
    const midY = parseFloat(matchMid![2]);
    expect(midX).toBeGreaterThan(100);
    expect(midX).toBeLessThan(595);
    expect(midY).toBeGreaterThan(80);
    expect(midY).toBeLessThan(377);

    // Run until converged -> lands cleanly on exact target and auto-sleeps rAF loop
    const framesToSettle = env.raf.flushAllFrames(60);
    expect(framesToSettle).toBeGreaterThan(1);
    expect(framesToSettle).toBeLessThan(30);
    expect(cursorEl.style.transform).toBe('translate3d(595px, 377px, 0)');
    expect(env.raf.pendingCount()).toBe(0);

    // Verify frame-rate independence: two 8ms steps equal one 16ms step of exponential smoothing
    const oneStep16 = stepExponentialCursorSmoothing(0, 0, 100, 50, 0.016);
    const halfStep1 = stepExponentialCursorSmoothing(0, 0, 100, 50, 0.008);
    const halfStep2 = stepExponentialCursorSmoothing(halfStep1.x, halfStep1.y, 100, 50, 0.008);
    expect(halfStep2.x).toBeCloseTo(oneStep16.x, 4);
    expect(halfStep2.y).toBeCloseTo(oneStep16.y, 4);

    // Verify nametag pill respects liveFlipX / liveFlipY
    act(() => {
      setFlipExternal!(true, false);
    });
    expect(flipXState).toBe(true);
    expect(flipYState).toBe(false);
    expect(pillEl.style.transform).toBe('scale(-1, 1)');

    act(() => {
      setFlipExternal!(true, true);
    });
    expect(pillEl.style.transform).toBe('scale(-1, -1)');
  });

  it('suppresses redundant outgoing CURSOR_MOVE during active stroke and derives remote cursor from STROKE_START/CHUNK/FINISH with 0 re-renders', () => {
    const sentPackets: Uint8Array[] = [];
    const sendSpy = vi
      .spyOn(multiplayerService, 'sendBinary')
      .mockImplementation((buf) => {
        sentPackets.push(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
      });
    const connSpy = vi.spyOn(multiplayerService, 'isConnected').mockReturnValue(true);
    (multiplayerService as unknown as { currentPeer: unknown }).currentPeer = {
      id: 'local-artist',
      name: 'Sora',
      color: '#3b82f6',
      role: 'editor',
    };
    multiplayerService.setLocalRole('editor');
    multiplayerService.clearSentAssetHashes();

    try {
      // 1. Hover cursor sends CODE_CURSOR_MOVE normally
      multiplayerService.sendCursor(40, 50, false, 'brush', true);
      expect(sentPackets.length).toBe(1);
      expect(sentPackets[0][2]).toBe(CODE_CURSOR_MOVE);

      // 2. Start stroke -> active drawing CURSOR_MOVE calls are suppressed!
      sentPackets.length = 0;
      const bs = makeTestBrush();
      multiplayerService.sendStrokeStart('st-1', 'layer-1', bs, 'brush', {
        x: 100,
        y: 120,
        pressure: 0.7,
        width: 10,
      });
      expect(sentPackets.length).toBe(1);
      expect(sentPackets[0][2]).toBe(CODE_STROKE_START);

      for (let i = 0; i < 20; i++) {
        multiplayerService.sendCursor(100 + i * 4, 120 + i * 2, true, 'brush', true);
      }
      // ZERO redundant CURSOR_MOVE packets emitted while stroke is active
      expect(sentPackets.filter((p) => p[2] === CODE_CURSOR_MOVE)).toHaveLength(0);

      // 3. Finish stroke -> emits CODE_STROKE_FINISH followed by final CODE_CURSOR_MOVE(isDrawing: false)
      sentPackets.length = 0;
      multiplayerService.sendStrokeFinish('st-1', 'layer-1', {
        x: 240,
        y: 260,
        pressure: 0.1,
        width: 2,
      });
      expect(sentPackets.length).toBe(2);
      expect(sentPackets[0][2]).toBe(CODE_STROKE_FINISH);
      expect(sentPackets[1][2]).toBe(CODE_CURSOR_MOVE);
      const finalCursor = multiplayerService.decodeBinaryPacket(toArrayBuffer(sentPackets[1]));
      expect(finalCursor).toMatchObject({
        type: 'CURSOR_MOVE',
        x: 240,
        y: 260,
        isDrawing: false,
      });
    } finally {
      sendSpy.mockRestore();
      connSpy.mockRestore();
      (multiplayerService as unknown as { currentPeer: unknown }).currentPeer = null;
    }

    // 4. Receiver side: incoming STROKE_START / STROKE_CHUNK / STROKE_FINISH update peerCursorStore with 0 React re-renders
    let renderCount = 0;
    let exposedCursorStore: ReturnType<typeof createPeerCursorStore> | null = null;

    function ReceiverHarness() {
      renderCount++;
      const mp = useMultiplayer({
        dimensions: { width: 1000, height: 1000 },
        colorMode: 'color',
        layers: [],
        showToast: () => {},
      });
      exposedCursorStore = mp.peerCursorStore;
      return <div data-count={mp.peers.length} />;
    }

    root = createRoot(env.container as unknown as HTMLElement);
    act(() => {
      root!.render(<ReceiverHarness />);
    });

    const emitIncoming = (msg: MultiplayerMessage) => {
      (multiplayerService as unknown as { notifyHandlers: (m: MultiplayerMessage) => void }).notifyHandlers(
        msg
      );
    };

    act(() => {
      emitIncoming({
        type: 'PEER_JOINED',
        senderId: 'peer-bob',
        peer: {
          id: 'peer-bob',
          name: 'Bob',
          color: '#10b981',
          role: 'editor',
          activeBrushName: 'G-Pen',
        },
      });
    });

    renderCount = 0;

    act(() => {
      emitIncoming({
        type: 'STROKE_START',
        senderId: 'peer-bob',
        strokeId: 'st-bob-1',
        peerId: 'peer-bob',
        peerName: 'Bob',
        peerColor: '#10b981',
        layerId: 'layer-1',
        tool: 'brush',
        brushSettings: makeTestBrush({ brushName: 'G-Pen' }),
        startPoint: { x: 10, y: 20, pressure: 0.6, width: 8 },
      });
      for (let i = 1; i <= 25; i++) {
        emitIncoming({
          type: 'STROKE_CHUNK',
          senderId: 'peer-bob',
          strokeId: 'st-bob-1',
          peerId: 'peer-bob',
          points: [{ x: 10 + i * 10, y: 20 + i * 5, pressure: 0.8, width: 10 }],
        });
      }
    });

    expect(renderCount).toBe(0);
    expect(exposedCursorStore!.get('peer-bob')).toMatchObject({
      x: 260,
      y: 145,
      isDrawing: true,
      tool: 'brush',
    });

    act(() => {
      emitIncoming({
        type: 'STROKE_FINISH',
        senderId: 'peer-bob',
        strokeId: 'st-bob-1',
        peerId: 'peer-bob',
        layerId: 'layer-1',
        endPoint: { x: 275, y: 155, pressure: 0.1, width: 2 },
      });
    });

    expect(renderCount).toBe(0);
    expect(exposedCursorStore!.get('peer-bob')).toMatchObject({
      x: 275,
      y: 155,
      isDrawing: false,
    });
  });
});

// =========================================================================
// 2. BOUNDED / LAZY REMOTE DRAFT CANVASES (HUGE MANGA & WEBTOON CANVASES)
// =========================================================================

describe('2. Bounded / Lazy Remote Draft Canvases', () => {
  let env: ReturnType<typeof installTestDomEnv>;
  let root: Root | null = null;

  beforeEach(() => {
    env = installTestDomEnv();
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    env.cleanup();
  });

  it('mounts ZERO peer <canvas> elements when peers are idle and lazily allocates bounded surfaces on huge 7016x9921 & 800x40000 canvases', () => {
    const mangaDims: CanvasDimensions = { width: 7016, height: 9921, dpi: 600 };
    const webtoonDims: CanvasDimensions = { width: 800, height: 40000, dpi: 300 };
    const viewportRect = { left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 };

    const manager = new RemoteDraftCanvasManager();
    const cursorStore = createPeerCursorStore();
    const peers: CollabPeer[] = [
      { id: 'p1', name: 'Aoi', color: '#f43f5e', role: 'editor' },
      { id: 'p2', name: 'Ren', color: '#3b82f6', role: 'editor' },
      { id: 'p3', name: 'Kai', color: '#10b981', role: 'editor' },
    ];

    const artboardRef = React.createRef<HTMLDivElement | null>();
    const minimalCanvasProps = {
      viewportRef: React.createRef<HTMLDivElement | null>(),
      dimensions: mangaDims,
      brushSettings: makeTestBrush(),
      onUpdateBrushSettings: () => {},
      zoom: 0.1,
      pan: { x: 640, y: 400 },
      rotation: 0,
      isSpaceDown: false,
      isShiftDown: false,
      isRotateModifier: false,
      isPanning: false,
      isRotating: false,
      onStartPan: () => {},
      onStartRotate: () => {},
      isHovering: false,
      cursorPos: null,
      onPointerDown: () => {},
      onPointerMove: () => {},
      onPointerUp: () => {},
      onPointerEnter: () => {},
      onPointerLeave: () => {},
      layers: [],
      getEffectiveOpacity: () => 1,
      isLayerEffectivelyVisible: () => true,
      interactionRef: React.createRef<HTMLDivElement | null>(),
      peers,
      peerCursorStore: cursorStore,
      remoteDraftManager: manager,
    } as unknown as CanvasAreaProps;

    root = createRoot(env.container as unknown as HTMLElement);
    act(() => {
      root!.render(
        <CanvasArtboardOverlays
          canvasProps={minimalCanvasProps}
          artboardRef={artboardRef}
          livePan={{ x: 640, y: 400 }}
          liveZoom={0.1}
          liveRotation={0}
          liveFlipX={false}
          liveFlipY={false}
        />
      );
    });

    // Idle room: 3 peers present, ZERO <canvas> elements mounted, 0 pixels allocated!
    const mountedCanvasesIdle = findAll(env.container, (el) => el.tagName === 'CANVAS');
    expect(mountedCanvasesIdle).toHaveLength(0);
    expect(manager.getActiveCount()).toBe(0);
    expect(manager.getTotalAllocatedPixels()).toBe(0);

    // 1. Peer starts drawing on 600 DPI 7016x9921 manga canvas (fit-to-screen zoom = 0.1)
    const mangaCanvas = manager.acquire('p1', {
      dimensions: mangaDims,
      viewportRect,
      camera: { pan: { x: 640, y: 400 }, zoom: 0.1, rotation: 0, flipX: false, flipY: false },
      dpr: 1,
    });
    expect(mangaCanvas).toBeDefined();
    expect(mangaCanvas!.width).toBeLessThanOrEqual(MAX_REMOTE_DRAFT_DIM);
    expect(mangaCanvas!.height).toBeLessThanOrEqual(MAX_REMOTE_DRAFT_DIM);
    // Must NEVER allocate full 7016x9921 (~69.6M px)
    expect(mangaCanvas!.width * mangaCanvas!.height).toBeLessThan(2_000_000);
    expect(findAll(env.container, (el) => el.tagName === 'CANVAS')).toHaveLength(1);

    // Release on stroke finish -> detached and backing store shrunk to 0x0
    manager.release('p1');
    expect(mangaCanvas!.width).toBe(0);
    expect(mangaCanvas!.height).toBe(0);
    expect(manager.getActiveCount()).toBe(0);
    expect(manager.getTotalAllocatedPixels()).toBe(0);
    expect(findAll(env.container, (el) => el.tagName === 'CANVAS')).toHaveLength(0);

    // 2. Peer starts drawing on tall 800x40000 Webtoon canvas (> 16384px GPU texture limit!)
    // Scrolled to y = 32000 at 100% zoom -> pan.y shifts document center (20000) so doc y=32000 is at viewport center (400)
    const webtoonCam = {
      pan: { x: 640, y: 400 - (32000 - 20000) * 1.0 },
      zoom: 1.0,
      rotation: 0,
      flipX: false,
      flipY: false,
    };
    const webtoonCanvas = manager.acquire('p2', {
      dimensions: webtoonDims,
      viewportRect,
      camera: webtoonCam,
      dpr: 1,
    });
    expect(webtoonCanvas).toBeDefined();
    // Recycled the released canvas element cleanly!
    expect(webtoonCanvas).toBe(mangaCanvas);
    expect(webtoonCanvas!.width).toBeLessThanOrEqual(MAX_REMOTE_DRAFT_DIM);
    expect(webtoonCanvas!.height).toBeLessThanOrEqual(MAX_REMOTE_DRAFT_DIM);
    expect(webtoonCanvas!.__draftScale).toBe(1.0);
    expect(webtoonCanvas!.__draftDocRect!.y).toBeGreaterThan(30000);
    expect(webtoonCanvas!.__draftDocRect!.y).toBeLessThan(32000);

    // 3. Even zoomed all the way out or without viewportRect, 800x40000 and 7016x9921 stay <= MAX_REMOTE_DRAFT_DIM
    const fallbackWebtoonSpec = computeRemoteDraftSurfaceSpec({
      dimensions: webtoonDims,
      viewportRect: null,
      camera: null,
    });
    expect(fallbackWebtoonSpec.surfaceW).toBeLessThanOrEqual(MAX_REMOTE_DRAFT_DIM);
    expect(fallbackWebtoonSpec.surfaceH).toBeLessThanOrEqual(MAX_REMOTE_DRAFT_DIM);

    const zoomedOutWebtoonSpec = computeRemoteDraftSurfaceSpec({
      dimensions: { width: 800, height: 50000 },
      viewportRect,
      camera: { pan: { x: 640, y: 400 }, zoom: 0.02, rotation: 0, flipX: false, flipY: false },
      dpr: 1,
    });
    expect(zoomedOutWebtoonSpec.surfaceW).toBeLessThanOrEqual(MAX_REMOTE_DRAFT_DIM);
    expect(zoomedOutWebtoonSpec.surfaceH).toBeLessThanOrEqual(MAX_REMOTE_DRAFT_DIM);

    manager.releaseAll();
    expect(manager.getTotalAllocatedPixels()).toBe(0);
  });

  it('preserves exact pixel alignment across zoom, pan, rotation, view flip, and canvases > 16384px, and recrops only when panned past margin', () => {
    const dims: CanvasDimensions = { width: 800, height: 50000 };
    const viewportRect = { left: 0, top: 0, right: 1200, bottom: 900, width: 1200, height: 900 };

    const configs = [
      { pan: { x: 600, y: 450 }, zoom: 0.05, rotation: 0, flipX: false, flipY: false, pt: { x: 400, y: 25000 } },
      { pan: { x: 600, y: 450 - (42000 - 25000) * 1.5 }, zoom: 1.5, rotation: 27, flipX: true, flipY: false, pt: { x: 350, y: 42000 } },
      { pan: { x: 600, y: 450 + (42000 - 25000) * 2.0 }, zoom: 2.0, rotation: -40, flipX: true, flipY: true, pt: { x: 420, y: 42000 } },
    ];

    for (const cfg of configs) {
      const spec = computeRemoteDraftSurfaceSpec({
        dimensions: dims,
        viewportRect,
        camera: {
          pan: cfg.pan,
          zoom: cfg.zoom,
          rotation: cfg.rotation,
          flipX: cfg.flipX,
          flipY: cfg.flipY,
        },
        dpr: 1,
      });

      expect(spec.surfaceW).toBeGreaterThan(0);
      expect(spec.surfaceH).toBeGreaterThan(0);
      expect(spec.surfaceW).toBeLessThanOrEqual(MAX_REMOTE_DRAFT_DIM);
      expect(spec.surfaceH).toBeLessThanOrEqual(MAX_REMOTE_DRAFT_DIM);

      // Backing pixel produced by ctx.setTransform(draftScale, 0, 0, draftScale, -docRect.x * draftScale, -docRect.y * draftScale)
      const u = (cfg.pt.x - spec.docRect.x) * spec.draftScale;
      const v = (cfg.pt.y - spec.docRect.y) * spec.draftScale;

      // Document coordinate displayed inside artboard via CSS translate3d(docRect.x, docRect.y, 0) + size (docRect.width, docRect.height)
      const displayedDocX = spec.docRect.x + (u / spec.surfaceW) * spec.docRect.width;
      const displayedDocY = spec.docRect.y + (v / spec.surfaceH) * spec.docRect.height;

      expect(displayedDocX).toBeCloseTo(cfg.pt.x, 5);
      expect(displayedDocY).toBeCloseTo(cfg.pt.y, 5);
    }

    // Verify recrop hysteresis: tiny pan stays inside margin (no recrop), big pan triggers recrop
    const baseSpec = computeRemoteDraftSurfaceSpec({
      dimensions: dims,
      viewportRect,
      camera: { pan: { x: 600, y: 450 }, zoom: 1.0, rotation: 0, flipX: false, flipY: false },
      dpr: 1,
    });
    const fakeCanvas = {
      width: baseSpec.surfaceW,
      height: baseSpec.surfaceH,
      __draftDocRect: baseSpec.docRect,
      __draftScale: baseSpec.draftScale,
    } as unknown as RemoteDraftCanvasElement;

    const smallPanSpec = computeRemoteDraftSurfaceSpec({
      dimensions: dims,
      viewportRect,
      camera: { pan: { x: 600, y: 410 }, zoom: 1.0, rotation: 0, flipX: false, flipY: false },
      dpr: 1,
    });
    expect(shouldReconfigureRemoteDraftSurface(fakeCanvas, smallPanSpec)).toBe(false);

    const bigPanSpec = computeRemoteDraftSurfaceSpec({
      dimensions: dims,
      viewportRect,
      camera: { pan: { x: 600, y: 450 - 2000 }, zoom: 1.0, rotation: 0, flipX: false, flipY: false },
      dpr: 1,
    });
    expect(shouldReconfigureRemoteDraftSurface(fakeCanvas, bigPanSpec)).toBe(true);
  });
});

// =========================================================================
// 3. rAF-COALESCED REMOTE STROKE RENDERING & DIRTY-RECT CLEARING
// =========================================================================

describe('3. RemoteStrokeRenderer rAF Coalescing & Dirty-Rect Clearing', () => {
  let env: ReturnType<typeof installTestDomEnv>;

  beforeEach(() => {
    env = installTestDomEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    env.cleanup();
  });

  it('coalesces multiple appendChunk calls in one frame into a single GPU flush and clears only padded dirty bounds on dispose', () => {
    const canUseGpuSpy = vi.spyOn(BrushEngine, 'canUseWebGlForBrush').mockReturnValue(true);
    const flushGpuSpy = vi.spyOn(BrushEngine, 'flushGpuDabs').mockReturnValue(true);

    const canvasEl = env.doc.createElement('canvas') as unknown as RemoteDraftCanvasElement;
    canvasEl.width = 2048;
    canvasEl.height = 2048;
    const mockCtx = (canvasEl as unknown as MockElement).getContext('2d')!;

    const session = new RemoteStrokeSession({
      strokeId: 'raf-stroke-1',
      peerId: 'peer-1',
      layerId: 'layer-1',
      tool: 'brush',
      brushSettings: makeTestBrush({ size: 12, spacing: 0.1 }),
      startPoint: { x: 300, y: 400, pressure: 0.8, width: 10 },
      colorMode: 'color',
    });

    session.start(canvasEl);

    // start() must NOT issue full-canvas clearRect(0, 0, 2048, 2048)
    expect(mockCtx.clearRectCalls).toHaveLength(0);
    // Initial start dot flushes once
    expect(flushGpuSpy).toHaveBeenCalledTimes(1);
    flushGpuSpy.mockClear();

    // Send 5 rapid STROKE_CHUNK packets within the same animation frame
    const chunks: Point[][] = [
      [
        { x: 310, y: 405, pressure: 0.8, width: 10 },
        { x: 320, y: 410, pressure: 0.85, width: 11 },
      ],
      [
        { x: 332, y: 416, pressure: 0.9, width: 11 },
        { x: 344, y: 422, pressure: 0.85, width: 11 },
      ],
      [{ x: 356, y: 428, pressure: 0.8, width: 10 }],
      [{ x: 368, y: 432, pressure: 0.75, width: 9 }],
      [{ x: 380, y: 435, pressure: 0.7, width: 8 }],
    ];

    for (const chunk of chunks) {
      session.appendChunk(chunk, canvasEl);
    }

    // Nothing flushed synchronously yet; all 5 chunks coalesced behind ONE pending rAF
    expect(flushGpuSpy).toHaveBeenCalledTimes(0);
    expect(env.raf.pendingCount()).toBe(1);
    expect(session.getPendingCount()).toBe(7);
    expect(session.getPoints().length).toBe(8);

    // Fire the single rAF -> ALL 5 chunks flush in ONE GPU call!
    env.raf.flushNextFrame(16.67);
    expect(flushGpuSpy).toHaveBeenCalledTimes(1);
    expect(session.getPendingCount()).toBe(0);
    expect(env.raf.pendingCount()).toBe(0);

    // Dispose -> clears ONLY padded dirty bounding region (far smaller than 2048x2048)
    session.dispose(canvasEl);
    expect(mockCtx.clearRectCalls).toHaveLength(1);
    const [cx, cy, cw, ch] = mockCtx.clearRectCalls[0];
    expect(cx).toBeGreaterThan(150);
    expect(cy).toBeGreaterThan(250);
    expect(cw).toBeGreaterThan(80);
    expect(ch).toBeGreaterThan(40);
    expect(cw).toBeLessThan(400);
    expect(ch).toBeLessThan(400);
    // Definitely NOT full canvas clearRect(0, 0, 2048, 2048)
    expect(cw * ch).toBeLessThan(canvasEl.width * canvasEl.height * 0.05);

    canUseGpuSpy.mockRestore();
    flushGpuSpy.mockRestore();
  });

  it('guarantees an immediate synchronous flush when finish() arrives before the next animation frame and maps dirty-rect through __draftDocRect/__draftScale', () => {
    const canUseGpuSpy = vi.spyOn(BrushEngine, 'canUseWebGlForBrush').mockReturnValue(true);
    const flushGpuSpy = vi.spyOn(BrushEngine, 'flushGpuDabs').mockReturnValue(true);

    const canvasEl = env.doc.createElement('canvas') as unknown as RemoteDraftCanvasElement;
    canvasEl.width = 1000;
    canvasEl.height = 1000;
    // Bounded viewport-cropped surface starting at doc (200, 300) with scale 0.5
    canvasEl.__draftDocRect = { x: 200, y: 300, width: 2000, height: 2000 };
    canvasEl.__draftScale = 0.5;
    const mockCtx = (canvasEl as unknown as MockElement).getContext('2d')!;

    const session = new RemoteStrokeSession({
      strokeId: 'raf-stroke-2',
      peerId: 'peer-2',
      layerId: 'layer-1',
      tool: 'brush',
      brushSettings: makeTestBrush({ size: 10, spacing: 0.1 }),
      startPoint: { x: 400, y: 500, pressure: 0.8, width: 8 },
      colorMode: 'color',
    });

    session.start(canvasEl);
    // Verify transform applied for bounded cropped surface: (0.5, 0, 0, 0.5, -100, -150)
    expect(mockCtx.setTransformCalls[0]).toEqual([0.5, 0, 0, 0.5, -100, -150]);
    flushGpuSpy.mockClear();

    session.appendChunk(
      [
        { x: 420, y: 510, pressure: 0.8, width: 8 },
        { x: 450, y: 525, pressure: 0.8, width: 8 },
      ],
      canvasEl
    );
    expect(flushGpuSpy).toHaveBeenCalledTimes(0);
    expect(env.raf.pendingCount()).toBe(1);

    // STROKE_FINISH arrives BEFORE the next animation frame -> must flush immediately & cancel rAF!
    session.finish(canvasEl, { x: 480, y: 540, pressure: 0.4, width: 4 });
    expect(flushGpuSpy).toHaveBeenCalledTimes(1);
    expect(session.getPendingCount()).toBe(0);
    expect(env.raf.pendingCount()).toBe(0);

    // Dispose -> clears only the scaled dirty region around backing pixel ((400-200)*0.5=100, (500-300)*0.5=100)
    session.dispose(canvasEl);
    expect(mockCtx.clearRectCalls).toHaveLength(1);
    const [cx, cy, cw, ch] = mockCtx.clearRectCalls[0];
    expect(cx).toBeGreaterThanOrEqual(40);
    expect(cx).toBeLessThan(110);
    expect(cy).toBeGreaterThanOrEqual(40);
    expect(cy).toBeLessThan(110);
    expect(cw).toBeLessThan(250);
    expect(ch).toBeLessThan(250);

    canUseGpuSpy.mockRestore();
    flushGpuSpy.mockRestore();
  });
});
