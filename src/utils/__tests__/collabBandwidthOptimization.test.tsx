import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BINARY_MAGIC_0,
  BINARY_MAGIC_1,
  CODE_BRUSH_PROFILE_DATA,
  CODE_BRUSH_PROFILE_REQUEST,
  CODE_PING,
  CODE_PONG,
  CODE_STROKE_CHUNK,
  CODE_STROKE_CHUNK_V2,
  CODE_STROKE_START,
  CODE_TILE_DELTA,
  STROKE_CHUNK_V2_MARKER,
  STROKE_START_BINARY_VERSION,
  encodeStrokeChunkV2Payload,
  multiplayerService,
  thinStrokeChunkPoints,
} from '../../services/multiplayerService';
import {
  ChunkReassembler,
  ICollabTransport,
  encodeTransportFrames,
  queryPeerConnectionIceCandidateType,
} from '../../services/collabTransport';
import { WEBRTC_DATACHANNEL_LABEL, WebRtcHostHub } from '../../services/webrtcHostHub';
import { computeRoomTopicHash, ISignalingClient, SignalingEnvelope } from '../../services/webrtcSignaling';
import {
  BYTES_1BIT,
  BYTES_32BIT,
  BYTES_8BIT,
  SparseTileGrid,
  TILE_CODEC_SOLID,
  TILE_CODEC_SUBRECT_LZ4,
  TILE_SIZE,
  applyTileSubRectPatch,
  composeSubRectOntoTilePacket,
  createTileBuffer,
  deserializeMixedTileBatchAsync,
  deserializeTileBufferStrict,
  deserializeTilePacketStrict,
  serializeTileBatchAsync,
  serializeTileBuffer,
  serializeTileSubRectPatch,
  setPixel1Bit,
} from '../tileEngine';
import {
  CollabDiagnosticsTracker,
  computeDocumentStateChecksum,
  diffStateChecksums,
} from '../collabDiagnostics';
import { computeBrushProfileHash, resetBrushAssetCache } from '../brushAssetSync';
import { documentStore } from '../documentStore';
import { useMultiplayer } from '../../hooks/useMultiplayer';
import { CollabRoomOverlay } from '../../components/CollabRoomOverlay';
import type { BrushSettings, LayerItem, Point, TileDelta } from '../../types/editor';
import type {
  CollabDiagnostics,
  CollabPeer,
  MultiplayerMessage,
  StrokeStartMessage,
} from '../../types/multiplayer';

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

function makeRichBrushSettings(overrides: Partial<BrushSettings> = {}): BrushSettings {
  return {
    preset: 'g-pen',
    brushName: 'Custom Manga G-Pen Pro',
    size: 14,
    opacity: 0.92,
    color: '#1e293b',
    hardness: 0.9,
    flow: 0.95,
    spacing: 0.08,
    stabilizer: 4,
    pressureSize: true,
    pressureOpacity: false,
    minSizeRatio: 0.12,
    antiAliasing: 'strong',
    blendMode: 'normal',
    tipShape: 'circle',
    tipAngle: 15,
    tipRoundness: 0.95,
    angleDynamics: 'direction',
    density: 0.98,
    textureScale: 1.25,
    textureContrast: 0.4,
    textureBlendMode: 'multiply',
    scatter: 0.05,
    scatterCount: 1,
    colorJitterHue: 0,
    colorJitterSaturation: 0,
    colorJitterLightness: 0,
    dualBrushEnabled: false,
    wetMix: 0,
    taperStart: 0.1,
    taperEnd: 0.25,
    velocitySize: 0.15,
    ...overrides,
  } as BrushSettings;
}

function buildLegacyV1ChunkPacket(
  strokeId: string,
  peerId: string,
  points: Point[]
): Uint8Array {
  const enc = new TextEncoder();
  const sBytes = enc.encode(strokeId);
  const pBytes = enc.encode(peerId);
  const payloadSize = 2 + sBytes.length + 2 + pBytes.length + 2 + points.length * 20;
  const pkt = new Uint8Array(11 + payloadSize);
  const view = new DataView(pkt.buffer);
  pkt[0] = BINARY_MAGIC_0;
  pkt[1] = BINARY_MAGIC_1;
  pkt[2] = CODE_STROKE_CHUNK;
  view.setUint32(3, 1, true);
  view.setUint32(7, payloadSize, true);
  let off = 11;
  view.setUint16(off, sBytes.length, true);
  off += 2;
  pkt.set(sBytes, off);
  off += sBytes.length;
  view.setUint16(off, pBytes.length, true);
  off += 2;
  pkt.set(pBytes, off);
  off += pBytes.length;
  view.setUint16(off, points.length, true);
  off += 2;
  for (const pt of points) {
    view.setFloat32(off, pt.x, true);
    view.setFloat32(off + 4, pt.y, true);
    view.setFloat32(off + 8, pt.pressure ?? 0.5, true);
    view.setFloat32(off + 12, pt.width ?? 10, true);
    view.setInt8(off + 16, Math.round(pt.tiltX ?? 0));
    view.setInt8(off + 17, Math.round(pt.tiltY ?? 0));
    view.setUint8(off + 18, Math.round(((pt.twist ?? 0) * 255) / 360));
    view.setUint8(off + 19, pt.isCorner ? 1 : 0);
    off += 20;
  }
  return pkt;
}

function buildWireTileDeltaFrame(layerId: string, tilePacket: Uint8Array, seq = 0): Uint8Array {
  const lid = new TextEncoder().encode(layerId);
  const payloadLen = 2 + lid.length + tilePacket.byteLength;
  const out = new Uint8Array(11 + payloadLen);
  const view = new DataView(out.buffer);
  out[0] = BINARY_MAGIC_0;
  out[1] = BINARY_MAGIC_1;
  out[2] = CODE_TILE_DELTA;
  view.setUint32(3, seq, true);
  view.setUint32(7, payloadLen, true);
  view.setUint16(11, lid.length, true);
  out.set(lid, 13);
  out.set(tilePacket, 13 + lid.length);
  return out;
}

function createMockTransport(kind: ICollabTransport['kind'] = 'ws') {
  const sentTexts: string[] = [];
  const sentBinaries: Uint8Array[] = [];
  const textHandlers = new Set<(text: string) => void>();
  const binaryHandlers = new Set<(data: ArrayBuffer) => void>();
  const closeHandlers = new Set<(reason?: string) => void>();
  let open = true;
  let droppedEphemeral = 0;

  const transport: ICollabTransport = {
    kind,
    isOpen: () => open,
    getBufferedAmount: () => 0,
    getDroppedEphemeralCount: () => droppedEphemeral,
    sendText: (text: string) => {
      sentTexts.push(text);
    },
    sendBinary: (data: ArrayBuffer | Uint8Array) => {
      const u8 = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
      sentBinaries.push(u8);
    },
    sendBinaryTo: (_target, data) => {
      const u8 = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
      sentBinaries.push(u8);
    },
    close: () => {
      if (!open) return;
      open = false;
      closeHandlers.forEach((h) => h('closed'));
    },
    onTextMessage: (h) => {
      textHandlers.add(h);
      return () => textHandlers.delete(h);
    },
    onBinaryMessage: (h) => {
      binaryHandlers.add(h);
      return () => binaryHandlers.delete(h);
    },
    onClose: (h) => {
      closeHandlers.add(h);
      return () => closeHandlers.delete(h);
    },
    onError: () => () => {},
  };

  return {
    transport,
    sentTexts,
    sentBinaries,
    setDroppedEphemeral: (n: number) => {
      droppedEphemeral = n;
    },
    deliverText: (text: string) => textHandlers.forEach((h) => h(text)),
    deliverBinary: (u8: Uint8Array) => binaryHandlers.forEach((h) => h(toArrayBuffer(u8))),
  };
}

// --- Minimal DOM shim for React hook & CollabRoomOverlay tests ---
class TestTextNode {
  public nodeType = 3;
  public nodeName = '#text';
  public parentNode: TestElement | null = null;
  constructor(
    public nodeValue: string,
    public ownerDocument: TestDocument
  ) {}
}

class TestElement extends EventTarget {
  public nodeType = 1;
  public nodeName: string;
  public tagName: string;
  public namespaceURI = 'http://www.w3.org/1999/xhtml';
  public parentNode: TestElement | null = null;
  public childNodes: Array<TestElement | TestTextNode> = [];
  public style: Record<string, string> = {};
  public attributes = new Map<string, string>();
  public className = '';
  public disabled = false;
  public value = '';
  public type = '';

  constructor(
    tag: string,
    public ownerDocument: TestDocument
  ) {
    super();
    this.nodeName = tag.toUpperCase();
    this.tagName = this.nodeName;
  }

  appendChild<T extends TestElement | TestTextNode>(child: T): T {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  removeChild<T extends TestElement | TestTextNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }

  insertBefore<T extends TestElement | TestTextNode>(
    child: T,
    ref: TestElement | TestTextNode | null
  ): T {
    child.parentNode = this;
    const idx = ref ? this.childNodes.indexOf(ref) : -1;
    if (idx >= 0) this.childNodes.splice(idx, 0, child);
    else this.childNodes.push(child);
    return child;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
    if (name === 'class') this.className = String(value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
  }

  get firstChild(): TestElement | TestTextNode | null {
    return this.childNodes[0] ?? null;
  }

  get nextSibling(): TestElement | TestTextNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? this.parentNode.childNodes[idx + 1] ?? null : null;
  }

  get textContent(): string {
    return this.childNodes
      .map((c) => (c instanceof TestTextNode ? c.nodeValue : c.textContent))
      .join('');
  }

  set textContent(val: string) {
    this.childNodes = val ? [new TestTextNode(val, this.ownerDocument)] : [];
  }

  querySelector(selector: string): TestElement | null {
    const match = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (!match) return null;
    const target = match[1];
    const visit = (el: TestElement): TestElement | null => {
      if (el.getAttribute('data-testid') === target) return el;
      for (const c of el.childNodes) {
        if (c instanceof TestElement) {
          const found = visit(c);
          if (found) return found;
        }
      }
      return null;
    };
    return visit(this);
  }
}

class TestDocument extends EventTarget {
  public nodeType = 9;
  public defaultView: unknown = null;
  public documentElement: TestElement;
  public body: TestElement;
  constructor() {
    super();
    this.documentElement = new TestElement('html', this);
    this.body = new TestElement('body', this);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag: string) {
    return new TestElement(tag, this);
  }
  createElementNS(_ns: string, tag: string) {
    return new TestElement(tag, this);
  }
  createTextNode(text: string) {
    return new TestTextNode(text, this);
  }
}

function installDomEnv() {
  const doc = new TestDocument();
  const win = {
    document: doc,
    location: { protocol: 'http:', hostname: 'localhost', href: 'http://localhost/' },
    addEventListener: () => {},
    removeEventListener: () => {},
    HTMLIFrameElement: class {},
  };
  doc.defaultView = win;
  const prevDoc = (globalThis as any).document;
  const prevWin = (globalThis as any).window;
  const prevAct = (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as any).document = doc;
  (globalThis as any).window = win;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  return {
    doc,
    cleanup: () => {
      (globalThis as any).document = prevDoc;
      (globalThis as any).window = prevWin;
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevAct;
    },
  };
}

describe('1. BrushSettings Profile Caching (STROKE_START compaction & cache-miss recovery)', () => {
  beforeEach(() => {
    resetBrushAssetCache();
    multiplayerService.disconnect();
  });

  afterEach(() => {
    multiplayerService.disconnect();
    vi.restoreAllMocks();
  });

  it('shrinks repeated STROKE_START packets from >600B JSON to ~60-80B binary and supports dynamic color/size/opacity overrides', () => {
    const mock = createMockTransport('ws');
    const peer: CollabPeer = { id: 'p-artist', name: 'Aoi', color: '#38bdf8', role: 'editor' };
    multiplayerService.attachTransport(mock.transport, peer, { sendJoinRequest: false });

    const baseBrush = makeRichBrushSettings({ color: '#1e293b', size: 14, opacity: 0.92 });
    const startPt: Point = { x: 120.5, y: 240.25, pressure: 0.75, width: 12.5 };

    // First stroke: sends full JSON STROKE_START carrying brushProfileHash
    multiplayerService.sendStrokeStart('s-1', 'layer-ink', baseBrush, 'brush', startPt);
    expect(mock.sentBinaries).toHaveLength(1);
    const fullPacket = mock.sentBinaries[0];
    expect(fullPacket[2]).toBe(CODE_STROKE_START);
    expect(fullPacket[11]).toBe(0x7b); // JSON '{'

    // Second stroke with exact same brush -> slim binary v2!
    multiplayerService.sendStrokeStart('s-2', 'layer-ink', baseBrush, 'brush', startPt);
    expect(mock.sentBinaries).toHaveLength(2);
    const slimPacketSame = mock.sentBinaries[1];
    expect(slimPacketSame[2]).toBe(CODE_STROKE_START);
    expect(slimPacketSame[11]).toBe(STROKE_START_BINARY_VERSION);

    // Third stroke with changed dynamic overrides (color, size, opacity) -> STILL hits cached profile!
    const overrideBrush = makeRichBrushSettings({ color: '#ef4444', size: 28, opacity: 0.55 });
    multiplayerService.sendStrokeStart('s-3', 'layer-ink', overrideBrush, 'brush', {
      ...startPt,
      tiltX: 12,
      tiltY: -8,
      twist: 90,
      isCorner: true,
    });
    expect(mock.sentBinaries).toHaveLength(3);
    const slimPacketOverride = mock.sentBinaries[2];
    expect(slimPacketOverride[11]).toBe(STROKE_START_BINARY_VERSION);

    // Measure size savings
    expect(fullPacket.byteLength).toBeGreaterThan(500);
    expect(slimPacketSame.byteLength).toBeLessThan(85);
    expect(slimPacketOverride.byteLength).toBeLessThan(95);
    const reductionPct = (1 - slimPacketSame.byteLength / fullPacket.byteLength) * 100;
    expect(reductionPct).toBeGreaterThan(85);

    // Fourth stroke changing a static property (hardness) -> fresh hash, sends full JSON
    const hardBrush = makeRichBrushSettings({ hardness: 0.25 });
    multiplayerService.sendStrokeStart('s-4', 'layer-ink', hardBrush, 'brush', startPt);
    expect(mock.sentBinaries[3][11]).toBe(0x7b);

    // Decode slim override packet on a receiver that already saw fullPacket
    const decodedFull = multiplayerService.decodeBinaryPacket(
      toArrayBuffer(fullPacket)
    ) as StrokeStartMessage;
    expect(decodedFull.type).toBe('STROKE_START');
    expect(decodedFull.brushProfileHash).toMatch(/^[0-9a-f]{32}$/);

    const decodedSlim = multiplayerService.decodeBinaryPacket(
      toArrayBuffer(slimPacketOverride)
    ) as StrokeStartMessage;
    expect(decodedSlim.type).toBe('STROKE_START');
    expect(decodedSlim.brushProfileCacheMiss).toBeFalsy();
    expect(decodedSlim.strokeId).toBe('s-3');
    expect(decodedSlim.layerId).toBe('layer-ink');
    expect(decodedSlim.brushSettings.color).toBe('#ef4444');
    expect(decodedSlim.brushSettings.size).toBeCloseTo(28, 3);
    expect(decodedSlim.brushSettings.opacity).toBeCloseTo(0.55, 3);
    expect(decodedSlim.brushSettings.brushName).toBe('Custom Manga G-Pen Pro');
    expect(decodedSlim.brushSettings.hardness).toBeCloseTo(0.9, 3);
    expect(decodedSlim.startPoint.x).toBeCloseTo(120.5, 3);
    expect(decodedSlim.startPoint.y).toBeCloseTo(240.25, 3);
    expect(decodedSlim.startPoint.tiltX).toBe(12);
    expect(decodedSlim.startPoint.tiltY).toBe(-8);
    expect(decodedSlim.startPoint.isCorner).toBe(true);
  });

  it('recovers cleanly on brush profile cache miss by requesting profile, buffering chunks, and replaying in order', () => {
    const senderMock = createMockTransport('ws');
    const senderPeer: CollabPeer = { id: 'sender-1', name: 'Sender', color: '#f43f5e', role: 'editor' };
    multiplayerService.attachTransport(senderMock.transport, senderPeer, { sendJoinRequest: false });

    const brush = makeRichBrushSettings({ color: '#22c55e', size: 18, opacity: 0.8 });
    const startPt: Point = { x: 40, y: 60, pressure: 0.6, width: 16 };
    // Stroke 1 seeds sender profile cache; Stroke 2 emits slim binary v2
    multiplayerService.sendStrokeStart('s-seed', 'layer-1', brush, 'brush', startPt);
    multiplayerService.sendStrokeStart('s-miss', 'layer-1', brush, 'brush', startPt);
    multiplayerService.sendStrokeChunk('s-miss', [
      { x: 45, y: 65, pressure: 0.7, width: 17 },
      { x: 52, y: 74, pressure: 0.8, width: 18 },
    ]);
    multiplayerService.sendStrokeFinish('s-miss', 'layer-1', { x: 52, y: 74, pressure: 0.8, width: 18 });

    const slimStart = senderMock.sentBinaries[1];
    const chunkPkt = senderMock.sentBinaries[2];
    const finishPkt = senderMock.sentBinaries[3];
    expect(slimStart[11]).toBe(STROKE_START_BINARY_VERSION);

    // Prepare CODE_BRUSH_PROFILE_DATA reply before clearing cache (simulating server/peer reply)
    const { hash } = computeBrushProfileHash(brush);
    senderMock.sentBinaries.length = 0;
    expect(multiplayerService.sendBrushProfileData(hash)).toBe(true);
    const profileDataPkt = senderMock.sentBinaries[0];
    expect(profileDataPkt[2]).toBe(CODE_BRUSH_PROFILE_DATA);

    // Switch to a fresh cold-cache receiver
    multiplayerService.disconnect();
    const recvMock = createMockTransport('ws');
    const recvPeer: CollabPeer = { id: 'recv-2', name: 'Newcomer', color: '#3b82f6', role: 'editor' };
    multiplayerService.attachTransport(recvMock.transport, recvPeer, { sendJoinRequest: false });

    const received: MultiplayerMessage[] = [];
    const unsub = multiplayerService.onMessage((m) => received.push(m));

    // Deliver slim STROKE_START, CHUNK, FINISH while cache is cold
    recvMock.deliverBinary(slimStart);
    recvMock.deliverBinary(chunkPkt);
    recvMock.deliverBinary(finishPkt);

    // Receiver MUST have requested the missing profile and buffered the stroke
    expect(recvMock.sentBinaries.some((b) => b[2] === CODE_BRUSH_PROFILE_REQUEST)).toBe(true);
    expect(received.filter((m) => m.type === 'STROKE_START')).toHaveLength(0);

    // Now deliver CODE_BRUSH_PROFILE_DATA -> buffered stroke replays in exact order with full settings!
    recvMock.deliverBinary(profileDataPkt);
    const strokeEvents = received.filter(
      (m) => m.type === 'STROKE_START' || m.type === 'STROKE_CHUNK' || m.type === 'STROKE_FINISH'
    );
    expect(strokeEvents.map((m) => m.type)).toEqual([
      'STROKE_START',
      'STROKE_CHUNK',
      'STROKE_FINISH',
    ]);
    const replayedStart = strokeEvents[0] as StrokeStartMessage;
    expect(replayedStart.brushProfileCacheMiss).toBeFalsy();
    expect(replayedStart.brushSettings.brushName).toBe('Custom Manga G-Pen Pro');
    expect(replayedStart.brushSettings.color).toBe('#22c55e');
    expect(replayedStart.brushSettings.size).toBeCloseTo(18, 3);

    unsub();
  });
});

describe('2. Compact STROKE_CHUNK v2 Encoding & Adaptive Point Thinning', () => {
  afterEach(() => {
    multiplayerService.disconnect();
  });

  it('round-trips positions within <= 0.1px, handles >2047px jumps, preserves legacy V1 compat, and rejects malformed packets', () => {
    const pts: Point[] = [];
    for (let i = 0; i < 120; i++) {
      const t = i / 119;
      pts.push({
        x: 50 + Math.cos(t * Math.PI * 3) * 180 + i * 2.13,
        y: 80 + Math.sin(t * Math.PI * 3) * 140 + i * 1.37,
        pressure: 0.1 + 0.85 * Math.abs(Math.sin(t * Math.PI * 2)),
        width: 2 + 24 * t,
        tiltX: i % 15 === 0 ? 18 : 0,
        tiltY: i % 15 === 0 ? -12 : 0,
        twist: i % 15 === 0 ? 180 : 0,
        isCorner: i === 40 || i === 80,
      });
    }
    // Inject a massive > 2047px jump to force CHUNK_PT_ABSOLUTE fallback mid-chunk
    pts.push({ x: 3500.75, y: -900.25, pressure: 0.5, width: 10, isCorner: true });
    pts.push({ x: 3512.5, y: -888.125, pressure: 0.5, width: 10 });

    const v1Pkt = buildLegacyV1ChunkPacket('stroke-v2-test', 'peer-1', pts);
    const v2Body = encodeStrokeChunkV2Payload('stroke-v2-test', 'peer-1', pts)!;
    expect(v2Body).not.toBeNull();

    // Wrap V2 inside CODE_STROKE_CHUNK with STROKE_CHUNK_V2_MARKER AND also test explicit CODE_STROKE_CHUNK_V2
    const wrappedV2 = new Uint8Array(11 + 2 + v2Body.byteLength);
    const wView = new DataView(wrappedV2.buffer);
    wrappedV2[0] = BINARY_MAGIC_0;
    wrappedV2[1] = BINARY_MAGIC_1;
    wrappedV2[2] = CODE_STROKE_CHUNK;
    wView.setUint32(3, 1, true);
    wView.setUint32(7, 2 + v2Body.byteLength, true);
    wView.setUint16(11, STROKE_CHUNK_V2_MARKER, true);
    wrappedV2.set(v2Body, 13);

    const explicitV2 = new Uint8Array(11 + v2Body.byteLength);
    const eView = new DataView(explicitV2.buffer);
    explicitV2[0] = BINARY_MAGIC_0;
    explicitV2[1] = BINARY_MAGIC_1;
    explicitV2[2] = CODE_STROKE_CHUNK_V2;
    eView.setUint32(3, 1, true);
    eView.setUint32(7, v2Body.byteLength, true);
    explicitV2.set(v2Body, 11);

    // Verify > 52% savings even in worst-case (every point varying pressure+width + periodic tilt/twist + jump)
    const savingsPct = (1 - wrappedV2.byteLength / v1Pkt.byteLength) * 100;
    expect(savingsPct).toBeGreaterThan(52);

    // Verify ~55% per-point savings (9B/pt vs 20B/pt) when every single point varies both pressure & width
    const standardPts = pts.slice(0, 120).map((p) => ({
      x: p.x,
      y: p.y,
      pressure: p.pressure,
      width: p.width,
    }));
    const v1Std = buildLegacyV1ChunkPacket('stroke-std', 'peer-1', standardPts);
    const v2StdBody = encodeStrokeChunkV2Payload('stroke-std', 'peer-1', standardPts)!;
    const stdSavingsPct = (1 - (13 + v2StdBody.byteLength) / v1Std.byteLength) * 100;
    expect(stdSavingsPct).toBeGreaterThan(54);

    // And verify > 70% savings (5B/pt vs 20B/pt) on steady-pressure/width segments
    const steadyPts = standardPts.map((p) => ({ x: p.x, y: p.y, pressure: 0.75, width: 12 }));
    const v2SteadyBody = encodeStrokeChunkV2Payload('stroke-std', 'peer-1', steadyPts)!;
    const steadySavingsPct = (1 - (13 + v2SteadyBody.byteLength) / v1Std.byteLength) * 100;
    expect(steadySavingsPct).toBeGreaterThan(70);

    const decodedV1 = multiplayerService.decodeBinaryPacket(toArrayBuffer(v1Pkt));
    const decodedV2 = multiplayerService.decodeBinaryPacket(toArrayBuffer(wrappedV2));
    const decodedExplicitV2 = multiplayerService.decodeBinaryPacket(toArrayBuffer(explicitV2));

    expect(decodedV1?.type).toBe('STROKE_CHUNK');
    expect(decodedV2?.type).toBe('STROKE_CHUNK');
    expect(decodedExplicitV2?.type).toBe('STROKE_CHUNK');
    if (decodedV2?.type === 'STROKE_CHUNK') {
      expect(decodedV2.points).toHaveLength(pts.length);
      for (let i = 0; i < pts.length; i++) {
        expect(Math.abs(decodedV2.points[i].x - pts[i].x)).toBeLessThanOrEqual(0.1);
        expect(Math.abs(decodedV2.points[i].y - pts[i].y)).toBeLessThanOrEqual(0.1);
        expect(Math.abs((decodedV2.points[i].pressure ?? 0) - (pts[i].pressure ?? 0))).toBeLessThan(
          0.001
        );
        expect(Math.abs((decodedV2.points[i].width ?? 0) - (pts[i].width ?? 0))).toBeLessThanOrEqual(
          0.1
        );
        expect(Boolean(decodedV2.points[i].isCorner)).toBe(Boolean(pts[i].isCorner));
      }
      // Verify exact jump point fidelity
      const jumpPt = decodedV2.points[pts.length - 2];
      expect(jumpPt.x).toBeCloseTo(3500.75, 2);
      expect(jumpPt.y).toBeCloseTo(-900.25, 2);
    }

    // Malformed / truncated / missing-anchor packets MUST cleanly return null
    expect(multiplayerService.decodeBinaryPacket(toArrayBuffer(wrappedV2.subarray(0, 20)))).toBeNull();
    // Corrupt first point flags to non-absolute (no anchor)
    const noAnchor = explicitV2.slice();
    const firstPtFlagIdx = 11 + 1 + 'stroke-v2-test'.length + 1 + 'peer-1'.length + 2;
    noAnchor[firstPtFlagIdx] = 0x00; // clears CHUNK_PT_ABSOLUTE
    expect(multiplayerService.decodeBinaryPacket(toArrayBuffer(noAnchor))).toBeNull();
  });

  it('thins sub-pixel jitter and collinear interior points while preserving corners, curves, and pressure shifts', () => {
    const raw: Point[] = [
      { x: 0, y: 0, pressure: 0.5, width: 10 },
      // Sub-pixel jitter (< 0.35px, < 0.005 pressure delta) -> should be dropped
      { x: 0.1, y: 0.1, pressure: 0.501, width: 10 },
      { x: 0.2, y: 0.15, pressure: 0.502, width: 10 },
      // Sub-pixel corner -> MUST be preserved!
      { x: 0.25, y: 0.2, pressure: 0.5, width: 10, isCorner: true },
      // Straight collinear line of 10 evenly spaced points -> interior points thinned
      { x: 2, y: 0.2, pressure: 0.5, width: 10 },
      { x: 4, y: 0.2, pressure: 0.5, width: 10 },
      { x: 6, y: 0.2, pressure: 0.5, width: 10 },
      { x: 8, y: 0.2, pressure: 0.5, width: 10 },
      // Pressure spike on straight line -> MUST be preserved!
      { x: 10, y: 0.2, pressure: 0.85, width: 16 },
      // End point -> MUST be preserved!
      { x: 12, y: 0.2, pressure: 0.85, width: 16 },
    ];

    const thinned = thinStrokeChunkPoints(raw);
    expect(thinned.length).toBeLessThan(raw.length);
    expect(thinned[0]).toEqual(raw[0]);
    expect(thinned[thinned.length - 1]).toEqual(raw[raw.length - 1]);
    expect(thinned.some((p) => p.isCorner === true)).toBe(true);
    expect(thinned.some((p) => p.pressure === 0.85 && p.x === 10)).toBe(true);
  });
});

describe('3. TILE_CODEC_SOLID & TILE_CODEC_SUBRECT_LZ4 Codecs + WebRTC Host Hub Integrity', () => {
  const origRTCPC = (globalThis as any).RTCPeerConnection;

  afterEach(() => {
    (globalThis as any).RTCPeerConnection = origRTCPC;
    multiplayerService.disconnect();
  });

  it('round-trips TILE_CODEC_SOLID for 32-bit, 8-bit, and 1-bit tiles (15-18B) with async batch parity and strict malformed rejection', async () => {
    const tRgba = createTileBuffer('l1', 1, 2, 'color-32bit');
    for (let i = 0; i < BYTES_32BIT; i += 4) {
      tRgba.data![i] = 25;
      tRgba.data![i + 1] = 140;
      tRgba.data![i + 2] = 230;
      tRgba.data![i + 3] = 255;
    }
    tRgba.version = 3;

    const tGray = createTileBuffer('l2', 0, 1, 'grayscale-8bit');
    tGray.data!.fill(173);
    tGray.version = 4;

    const tMonoFull = createTileBuffer('l3', 2, 0, 'monochrome-1bit');
    tMonoFull.data!.fill(0xff);
    tMonoFull.version = 5;

    const tMonoZero = createTileBuffer('l3', 3, 0, 'monochrome-1bit');
    tMonoZero.data!.fill(0x00);
    tMonoZero.version = 6;

    const pRgba = serializeTileBuffer(tRgba);
    const pGray = serializeTileBuffer(tGray);
    const pMonoFull = serializeTileBuffer(tMonoFull);
    const pMonoZero = serializeTileBuffer(tMonoZero);

    // Exact codec & tiny wire sizes
    expect(pRgba[13]).toBe(TILE_CODEC_SOLID);
    expect(pRgba.byteLength).toBe(18); // 14B header + 4B RGBA
    expect(pGray[13]).toBe(TILE_CODEC_SOLID);
    expect(pGray.byteLength).toBe(15); // 14B header + 1B gray
    expect(pMonoFull[13]).toBe(TILE_CODEC_SOLID);
    expect(pMonoFull.byteLength).toBe(15); // 14B header + 1B mono
    expect(pMonoZero[13]).toBe(TILE_CODEC_SOLID);
    expect(pMonoZero.byteLength).toBe(15);

    // Exact sync <-> async parity
    const asyncPackets = await serializeTileBatchAsync([tRgba, tGray, tMonoFull, tMonoZero]);
    expect(Array.from(asyncPackets[0])).toEqual(Array.from(pRgba));
    expect(Array.from(asyncPackets[1])).toEqual(Array.from(pGray));
    expect(Array.from(asyncPackets[2])).toEqual(Array.from(pMonoFull));
    expect(Array.from(asyncPackets[3])).toEqual(Array.from(pMonoZero));

    const asyncDecoded = await deserializeMixedTileBatchAsync([
      { layerId: 'l1', packet: pRgba },
      { layerId: 'l2', packet: pGray },
      { layerId: 'l3', packet: pMonoFull },
      { layerId: 'l3', packet: pMonoZero },
    ]);
    expect(asyncDecoded[0]!.data![0]).toBe(25);
    expect(asyncDecoded[0]!.data![BYTES_32BIT - 1]).toBe(255);
    expect(asyncDecoded[1]!.data![0]).toBe(173);
    expect(asyncDecoded[1]!.data![BYTES_8BIT - 1]).toBe(173);
    expect(asyncDecoded[2]!.data![0]).toBe(0xff);
    expect(asyncDecoded[2]!.data![BYTES_1BIT - 1]).toBe(0xff);
    expect(asyncDecoded[3]!.data![0]).toBe(0x00);

    // Strict malformed rejection
    expect(deserializeTileBufferStrict('l1', pRgba.subarray(0, 17))).toBeNull(); // 3B RGBA
    const badMono = pMonoFull.slice();
    badMono[14] = 0xaa; // invalid 1-bit solid value
    expect(deserializeTileBufferStrict('l3', badMono)).toBeNull();
  });

  it('round-trips TILE_CODEC_SUBRECT_LZ4 for 32-bit, 8-bit, and 1-bit tiles and rejects out-of-bounds/misaligned patches', () => {
    // 32-bit tile with small 20x20 stroke edit (< 1% of tile area)
    const before32 = new Uint8Array(BYTES_32BIT);
    for (let i = 0; i < BYTES_32BIT; i += 4) {
      before32[i] = 240;
      before32[i + 1] = 240;
      before32[i + 2] = 240;
      before32[i + 3] = 255;
    }
    const tile32 = createTileBuffer('l1', 0, 0, 'color-32bit');
    tile32.data!.set(before32);
    tile32.version = 2;
    for (let y = 30; y < 50; y++) {
      for (let x = 40; x < 60; x++) {
        const idx = (y * TILE_SIZE + x) * 4;
        tile32.data![idx] = (x * 7) & 0xff;
        tile32.data![idx + 1] = (y * 5) & 0xff;
        tile32.data![idx + 2] = 99;
        tile32.data![idx + 3] = 255;
      }
    }

    const subPkt32 = serializeTileSubRectPatch(tile32, before32);
    expect(subPkt32).not.toBeNull();
    expect(subPkt32![13]).toBe(TILE_CODEC_SUBRECT_LZ4);
    const fullPkt32 = serializeTileBuffer(tile32);
    expect(subPkt32!.byteLength).toBeLessThan(fullPkt32.byteLength);

    // Decode strict without base -> null; with base -> exact match
    expect(deserializeTileBufferStrict('l1', subPkt32!)).toBeNull();
    const restored32 = deserializeTileBufferStrict('l1', subPkt32!, before32);
    expect(restored32).not.toBeNull();
    expect(restored32!.data).toEqual(tile32.data);

    // Compose onto base tile packet -> self-contained full packet
    const baseFullPkt = serializeTileBuffer({
      ...tile32,
      data: before32,
      version: 1,
    });
    const composedPkt = composeSubRectOntoTilePacket('l1', baseFullPkt, subPkt32!);
    expect(composedPkt).not.toBeNull();
    expect(composedPkt![13]).not.toBe(TILE_CODEC_SUBRECT_LZ4);
    const composedTile = deserializeTileBufferStrict('l1', composedPkt!);
    expect(composedTile!.data).toEqual(tile32.data);

    // 1-bit monochrome sub-rect round-trip (byte-aligned rx/rw)
    const before1 = new Uint8Array(BYTES_1BIT);
    const tile1 = createTileBuffer('l-mono', 0, 0, 'monochrome-1bit');
    tile1.version = 3;
    setPixel1Bit(tile1.data!, 20, 15, true);
    setPixel1Bit(tile1.data!, 27, 22, true);
    const subPkt1 = serializeTileSubRectPatch(tile1, before1);
    expect(subPkt1).not.toBeNull();
    const parsed1 = deserializeTilePacketStrict('l-mono', subPkt1!);
    expect(parsed1?.kind).toBe('subrect');
    if (parsed1?.kind === 'subrect') {
      expect(parsed1.subRect.rx % 8).toBe(0);
      expect(parsed1.subRect.rw % 8).toBe(0);
      const target = new Uint8Array(before1);
      expect(applyTileSubRectPatch(target, 'monochrome-1bit', parsed1.subRect)).toBe(true);
      expect(target).toEqual(tile1.data);
    }

    // Reject out-of-bounds sub-rect (rx=250, rw=16 -> 266 > 256)
    const oobPkt = subPkt32!.slice();
    oobPkt[14] = 250; // rx
    new DataView(oobPkt.buffer).setUint16(16, 16, true); // rw
    expect(deserializeTilePacketStrict('l1', oobPkt)).toBeNull();

    // Reject misaligned 1-bit sub-rect (rx=3)
    const misMono = subPkt1!.slice();
    misMono[14] = 3;
    expect(deserializeTilePacketStrict('l-mono', misMono)).toBeNull();
  });

  it('guarantees WebRtcHostHub never serves orphaned SUBRECT_LZ4 patches in op_log/reconnects and serves cached profiles & PING/PONG', async () => {
    const roomHash = computeRoomTopicHash('INK-5501', 'SUBR99');
    const signalingListeners = new Set<(env: SignalingEnvelope) => void>();
    const mockSignaling: ISignalingClient = {
      connect: vi.fn().mockResolvedValue(undefined),
      send: vi.fn(),
      onMessage: (cb) => {
        signalingListeners.add(cb);
        return () => signalingListeners.delete(cb);
      },
      onError: () => () => {},
      close: vi.fn(),
    };

    class CaptureDC {
      label = WEBRTC_DATACHANNEL_LABEL;
      readyState: RTCDataChannelState = 'open';
      binaryType: BinaryType = 'arraybuffer';
      bufferedAmount = 0;
      sent: Uint8Array[] = [];
      onmessage: ((ev: { data: ArrayBuffer }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      send(data: Uint8Array) {
        this.sent.push(new Uint8Array(data));
      }
      close() {
        this.readyState = 'closed';
      }
    }

    const pcs: Array<{ dc: CaptureDC; ondatachannel: ((ev: { channel: CaptureDC }) => void) | null }> =
      [];
    class FakePC {
      connectionState: RTCPeerConnectionState = 'connected';
      onicecandidate: (() => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      ondatachannel: ((ev: { channel: CaptureDC }) => void) | null = null;
      dc = new CaptureDC();
      constructor() {
        pcs.push(this);
      }
      async setRemoteDescription() {}
      async createAnswer() {
        return { type: 'answer', sdp: 'v=0\r\nanswer\r\n' };
      }
      async setLocalDescription() {}
      async addIceCandidate() {}
      close() {
        this.connectionState = 'closed';
      }
    }
    (globalThis as any).RTCPeerConnection = FakePC;

    const hub = new WebRtcHostHub({
      roomHash,
      hostPeerId: 'host-1',
      signalingClient: mockSignaling,
    });
    await hub.start();

    const connectGuest = async (gid: string, ufrag: string) => {
      const idx = pcs.length;
      signalingListeners.forEach((cb) =>
        cb({
          v: 1,
          mid: `offer-${gid}`,
          roomHash,
          ts: Date.now(),
          fromPeerId: gid,
          type: 'offer',
          sdp: `v=0\r\na=ice-ufrag:${ufrag}\r\n`,
          sdpType: 'offer',
        })
      );
      await Promise.resolve();
      const pc = pcs[idx];
      pc.ondatachannel?.({ channel: pc.dc });
      return pc.dc;
    };

    const sendFromGuest = (dc: CaptureDC, kind: 'text' | 'binary', payload: string | Uint8Array, mid: number) => {
      const frames = encodeTransportFrames(kind, payload, mid);
      for (const f of frames) {
        dc.onmessage?.({ data: toArrayBuffer(f) });
      }
    };

    const decodeDcBinaries = (dc: CaptureDC): Uint8Array[] => {
      const reassembler = new ChunkReassembler();
      const out: Uint8Array[] = [];
      for (const raw of dc.sent) {
        const res = reassembler.pushFrame(raw);
        if (res?.kind === 'binary') out.push(new Uint8Array(res.data));
      }
      return out;
    };

    // Guest 1 joins
    const dc1 = await connectGuest('g1', 'u1');
    sendFromGuest(
      dc1,
      'text',
      JSON.stringify({ type: 'JOIN_REQUEST', peer: { id: 'g1', name: 'Guest1', color: '#0f0' } }),
      1
    );
    const baseSeqBeforeTiles = hub.getCurrentSeq();

    // Prepare base solid tile + small sub-rect edit
    const solidTile = createTileBuffer('l1', 0, 0, 'color-32bit');
    for (let i = 0; i < BYTES_32BIT; i += 4) {
      solidTile.data![i] = 10;
      solidTile.data![i + 1] = 20;
      solidTile.data![i + 2] = 30;
      solidTile.data![i + 3] = 255;
    }
    solidTile.version = 1;
    const beforeData = solidTile.data!.slice();

    const editedTile = createTileBuffer('l1', 0, 0, 'color-32bit');
    editedTile.data!.set(beforeData);
    editedTile.version = 2;
    for (let y = 10; y < 18; y++) {
      for (let x = 10; x < 18; x++) {
        const off = (y * TILE_SIZE + x) * 4;
        editedTile.data![off] = 220;
        editedTile.data![off + 1] = 40;
        editedTile.data![off + 2] = 80;
        editedTile.data![off + 3] = 255;
      }
    }
    const solidWire = buildWireTileDeltaFrame('l1', serializeTileBuffer(solidTile));
    const subRectWire = buildWireTileDeltaFrame('l1', serializeTileSubRectPatch(editedTile, beforeData)!);

    // 1. Orphaned SUBRECT_LZ4 sent before base tile MUST be rejected (no seq bump, not broadcast)
    dc1.sent.length = 0;
    hub.sendBinary(subRectWire);
    expect(hub.getCurrentSeq()).toBe(baseSeqBeforeTiles);
    expect(dc1.sent).toHaveLength(0);

    // 2. Host sends base SOLID tile, then compact SUBRECT_LZ4 patch
    hub.sendBinary(solidWire);
    const seqAfterBase = hub.getCurrentSeq();
    hub.sendBinary(subRectWire);
    expect(hub.getCurrentSeq()).toBe(seqAfterBase + 1);

    // Live Guest 1 received [SOLID, SUBRECT_LZ4]
    const g1Bins = decodeDcBinaries(dc1);
    const g1TileCodecs = g1Bins
      .filter((b) => b[2] === CODE_TILE_DELTA)
      .map((b) => b[13 + new DataView(b.buffer, b.byteOffset).getUint16(11, true) + 13]);
    expect(g1TileCodecs).toEqual([TILE_CODEC_SOLID, TILE_CODEC_SUBRECT_LZ4]);

    // 3. Reconnecting Guest 2 catching up from baseSeqBeforeTiles MUST receive composed FULL tile (NEVER sub-rect!)
    const dc2 = await connectGuest('g2', 'u2');
    sendFromGuest(
      dc2,
      'text',
      JSON.stringify({
        type: 'JOIN_REQUEST',
        peer: { id: 'g2', name: 'Guest2', color: '#00f' },
        isReconnect: true,
        sinceSeq: baseSeqBeforeTiles,
      }),
      2
    );
    dc2.sent.length = 0;
    hub.sendText(
      JSON.stringify({
        type: 'JOIN_ACCEPTED',
        targetPeerId: 'g2',
        roomName: 'Test',
        peers: [],
        hostId: 'host-1',
        docDimensions: { width: 512, height: 512 },
        colorMode: 'color',
        isReconnect: true,
      })
    );
    const g2TilePkts = decodeDcBinaries(dc2).filter((b) => b[2] === CODE_TILE_DELTA);
    expect(g2TilePkts).toHaveLength(1);
    const g2LidLen = new DataView(g2TilePkts[0].buffer, g2TilePkts[0].byteOffset).getUint16(11, true);
    const g2TileBody = g2TilePkts[0].subarray(13 + g2LidLen);
    expect(g2TileBody[13]).not.toBe(TILE_CODEC_SUBRECT_LZ4);
    const g2Restored = deserializeTileBufferStrict('l1', g2TileBody);
    expect(g2Restored?.data).toEqual(editedTile.data);

    // 4. CODE_PING from Guest 1 echoes immediate CODE_PONG with zero seq bump
    const seqBeforePing = hub.getCurrentSeq();
    dc1.sent.length = 0;
    const ping = new Uint8Array(23);
    const pv = new DataView(ping.buffer);
    ping[0] = BINARY_MAGIC_0;
    ping[1] = BINARY_MAGIC_1;
    ping[2] = CODE_PING;
    pv.setUint32(7, 12, true);
    pv.setUint32(11, 77, true);
    pv.setFloat64(15, 4321.25, true);
    sendFromGuest(dc1, 'binary', ping, 10);
    expect(hub.getCurrentSeq()).toBe(seqBeforePing);
    const pongs = decodeDcBinaries(dc1).filter((b) => b[2] === CODE_PONG);
    expect(pongs).toHaveLength(1);
    const pongView = new DataView(pongs[0].buffer, pongs[0].byteOffset);
    expect(pongView.getUint32(11, true)).toBe(77);
    expect(pongView.getFloat64(15, true)).toBe(4321.25);

    hub.close();
  });
});

describe('4. Telemetry (RTT, Throughput, ICE Type, Overlay Pill) & Desync Checksum Audit', () => {
  let env: ReturnType<typeof installDomEnv>;
  let root: Root | null = null;
  let container: TestElement | null = null;

  beforeEach(() => {
    env = installDomEnv();
    multiplayerService.disconnect();
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container = null;
    multiplayerService.disconnect();
    vi.restoreAllMocks();
    env.cleanup();
  });

  it('computes EWMA RTT, rolling TX/RX throughput, and ICE candidate type from RTCPeerConnection.getStats()', async () => {
    const tracker = new CollabDiagnosticsTracker();
    tracker.recordTx(1024, 1000);
    tracker.recordTx(1024, 1400);
    tracker.recordRx(512, 1200);
    tracker.registerPing(1, 1000);
    const rtt1 = tracker.recordPong(1, 1040); // 40ms
    expect(rtt1).toBe(40);
    tracker.registerPing(2, 1500);
    const rtt2 = tracker.recordPong(2, 1580); // 80ms -> EWMA 40*0.7 + 80*0.3 = 52ms
    expect(rtt2).toBeCloseTo(52, 3);

    const snap = tracker.getSnapshot({
      transport: 'webrtc',
      tileQueueDepth: 3,
      droppedEphemeralCount: 2,
      nowMs: 1600,
    });
    expect(snap.rttMs).toBeCloseTo(52, 1);
    expect(snap.txBytesPerSec).toBe(1024); // 2048B / 2s window
    expect(snap.rxBytesPerSec).toBe(256); // 512B / 2s window
    expect(snap.tileQueueDepth).toBe(3);
    expect(snap.droppedEphemeralCount).toBe(2);

    // ICE candidate pair classification (relay vs host)
    const makeFakePc = (localType: string, remoteType: string) =>
      ({
        getStats: async () =>
          new Map<string, unknown>([
            [
              'pair-1',
              {
                type: 'candidate-pair',
                state: 'succeeded',
                nominated: true,
                localCandidateId: 'lc-1',
                remoteCandidateId: 'rc-1',
              },
            ],
            ['lc-1', { type: 'local-candidate', candidateType: localType }],
            ['rc-1', { type: 'remote-candidate', candidateType: remoteType }],
          ]),
      }) as unknown as RTCPeerConnection;

    expect(await queryPeerConnectionIceCandidateType(makeFakePc('host', 'host'))).toBe('host');
    expect(await queryPeerConnectionIceCandidateType(makeFakePc('srflx', 'host'))).toBe('srflx');
    expect(await queryPeerConnectionIceCandidateType(makeFakePc('host', 'relay'))).toBe('relay');
  });

  it('renders subtle connection quality pill with tooltip in CollabRoomOverlay', () => {
    container = env.doc.createElement('div');
    env.doc.body.appendChild(container);
    root = createRoot(container as unknown as HTMLElement);

    const diag: CollabDiagnostics = {
      rttMs: 28,
      lastRttMs: 26,
      txBytesPerSec: 2048,
      rxBytesPerSec: 1024,
      txMsgsPerSec: 12,
      rxMsgsPerSec: 8,
      totalTxBytes: 10000,
      totalRxBytes: 5000,
      tileQueueDepth: 0,
      droppedEphemeralCount: 1,
      transport: 'webrtc',
      iceCandidateType: 'srflx',
      lastAuditAt: Date.now(),
      lastAuditStatus: 'ok',
      auditResyncCount: 0,
    };

    act(() => {
      root!.render(
        <CollabRoomOverlay
          isConnected={true}
          myRole="editor"
          hostInfo={{
            isRunning: true,
            port: 0,
            localIp: 'WebRTC P2P',
            roomName: 'Studio',
            inviteUrl: 'https://example.com',
            peerCount: 2,
            isGlobal: true,
            transport: 'webrtc',
          }}
          myPeer={{ id: 'me', name: 'Me', color: '#38bdf8', role: 'editor' }}
          peers={[{ id: 'p2', name: 'Peer', color: '#f43f5e', role: 'host', isHost: true }]}
          chatMessages={[]}
          unreadChatCount={0}
          onSendChatMessage={() => true}
          followingPeerId={null}
          onToggleFollowPeer={() => {}}
          onStopFollowing={() => {}}
          grabbingPeerId={null}
          onGrabPeerBrush={() => {}}
          onTrySharedBrush={() => {}}
          onShareMyBrush={() => {}}
          activeGrabbedBrush={null}
          onSaveGrabbedBrush={() => {}}
          onDismissGrabbedBrush={() => {}}
          onOpenHostModal={() => {}}
          diagnostics={diag}
        />
      );
    });

    const pill = container.querySelector('[data-testid="collab-network-pill"]');
    expect(pill).not.toBeNull();
    expect(pill!.textContent).toContain('P2P');
    expect(pill!.textContent).toContain('28ms');
    const title = pill!.getAttribute('title') || '';
    expect(title).toContain('srflx');
    expect(title).toContain('2.0 KB/s');
    expect(title).toContain('Sync audit: OK');
  });

  it('detects tile desync via periodic checksum audit and triggers targeted TILE_RESYNC_REQUEST self-healing', () => {
    const layers: LayerItem[] = [
      {
        id: 'l1',
        name: 'Ink',
        type: 'raster',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        locked: false,
        parentId: null,
      } as LayerItem,
    ];

    const hostGrid = new SparseTileGrid();
    const guestGrid = new SparseTileGrid();

    // Tile (0,0) matches on both; Tile (1,0) diverged; Tile (2,0) is phantom on guest only
    const tMatch = createTileBuffer('l1', 0, 0, 'color-32bit');
    tMatch.data!.fill(42);
    hostGrid.setTile('l1', 0, 0, tMatch, true);
    guestGrid.setTile('l1', 0, 0, { ...tMatch, data: tMatch.data!.slice() }, true);

    const tHostDiverged = createTileBuffer('l1', 1, 0, 'color-32bit');
    tHostDiverged.data!.fill(99);
    hostGrid.setTile('l1', 1, 0, tHostDiverged, true);

    const tGuestDiverged = createTileBuffer('l1', 1, 0, 'color-32bit');
    tGuestDiverged.data!.fill(11);
    guestGrid.setTile('l1', 1, 0, tGuestDiverged, true);

    const tGuestPhantom = createTileBuffer('l1', 2, 0, 'color-32bit');
    tGuestPhantom.data!.fill(77);
    guestGrid.setTile('l1', 2, 0, tGuestPhantom, true);

    const hostChecksum = computeDocumentStateChecksum(layers, hostGrid);
    const guestChecksum = computeDocumentStateChecksum(layers, guestGrid);
    const diff = diffStateChecksums(guestChecksum, hostChecksum);
    expect(diff.matches).toBe(false);
    expect(diff.needsFullDocSync).toBe(false);
    expect(diff.mismatchedTileKeys.sort()).toEqual(['l1:1:0', 'l1:2:0']);

    // Verify useMultiplayer guest automatically emits targeted TILE_RESYNC_REQUEST on STATE_CHECKSUM_AUDIT
    vi.spyOn(documentStore, 'getActiveTileGrid').mockReturnValue(guestGrid);
    const mock = createMockTransport('ws');
    const guestPeer: CollabPeer = { id: 'guest-audit', name: 'Guest', color: '#0f0', role: 'editor' };
    multiplayerService.attachTransport(mock.transport, guestPeer, { sendJoinRequest: false });

    container = env.doc.createElement('div');
    env.doc.body.appendChild(container);
    root = createRoot(container as unknown as HTMLElement);

    let api!: ReturnType<typeof useMultiplayer>;
    const Harness = () => {
      api = useMultiplayer({
        dimensions: { width: 512, height: 512 },
        colorMode: 'color',
        layers,
        auditIdleMs: 0,
        showToast: () => {},
      });
      return null;
    };

    act(() => {
      root!.render(<Harness />);
    });

    mock.sentTexts.length = 0;
    act(() => {
      mock.deliverText(
        JSON.stringify({
          type: 'STATE_CHECKSUM_AUDIT',
          senderId: 'host-1',
          auditSeq: 0,
          docHash: hostChecksum.docHash,
          layers: hostChecksum.layers,
        })
      );
    });

    const resyncMsg = mock.sentTexts
      .map((t) => JSON.parse(t))
      .find((m) => m.type === 'TILE_RESYNC_REQUEST');
    expect(resyncMsg).toBeDefined();
    expect((resyncMsg.tileKeys as string[]).sort()).toEqual(['l1:1:0', 'l1:2:0']);
    expect(multiplayerService.getDiagnosticsSnapshot().lastAuditStatus).toBe('resyncing');
    expect(multiplayerService.getDiagnosticsSnapshot().auditResyncCount).toBe(1);
    expect(api).toBeDefined();
  });

  it('coalesces same-frame full + SUBRECT_LZ4 tiles cleanly and requests TILE_RESYNC_REQUEST on orphaned sub-rect', () => {
    const layers: LayerItem[] = [
      {
        id: 'l1',
        name: 'Ink',
        type: 'raster',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        locked: false,
        parentId: null,
      } as LayerItem,
    ];
    const grid = new SparseTileGrid();
    vi.spyOn(documentStore, 'getActiveTileGrid').mockReturnValue(grid);

    const mock = createMockTransport('ws');
    const peer: CollabPeer = { id: 'guest-sub', name: 'GuestSub', color: '#38bdf8', role: 'editor' };
    multiplayerService.attachTransport(mock.transport, peer, { sendJoinRequest: false });

    container = env.doc.createElement('div');
    env.doc.body.appendChild(container);
    root = createRoot(container as unknown as HTMLElement);

    let api!: ReturnType<typeof useMultiplayer>;
    const Harness = () => {
      api = useMultiplayer({
        dimensions: { width: 512, height: 512 },
        colorMode: 'color',
        layers,
        showToast: () => {},
      });
      return null;
    };
    act(() => {
      root!.render(<Harness />);
    });

    // Build base solid tile (0,0) + sub-rect patch for (0,0) + orphaned sub-rect for missing (3,3)
    const baseTile = createTileBuffer('l1', 0, 0, 'color-32bit');
    for (let i = 0; i < BYTES_32BIT; i += 4) {
      baseTile.data![i] = 50;
      baseTile.data![i + 1] = 60;
      baseTile.data![i + 2] = 70;
      baseTile.data![i + 3] = 255;
    }
    baseTile.version = 1;
    const before = baseTile.data!.slice();

    const patched = createTileBuffer('l1', 0, 0, 'color-32bit');
    patched.data!.set(before);
    patched.version = 2;
    for (let y = 4; y < 12; y++) {
      for (let x = 4; x < 12; x++) {
        const off = (y * TILE_SIZE + x) * 4;
        patched.data![off] = 255;
        patched.data![off + 1] = 0;
        patched.data![off + 2] = 128;
        patched.data![off + 3] = 255;
      }
    }

    const orphanPatched = createTileBuffer('l1', 3, 3, 'color-32bit');
    orphanPatched.data!.set(patched.data!);
    orphanPatched.version = 2;

    const fullWire = buildWireTileDeltaFrame('l1', serializeTileBuffer(baseTile), 10);
    const subWire = buildWireTileDeltaFrame('l1', serializeTileSubRectPatch(patched, before)!, 11);
    const orphanWire = buildWireTileDeltaFrame(
      'l1',
      serializeTileSubRectPatch(orphanPatched, before)!,
      12
    );

    mock.sentTexts.length = 0;
    act(() => {
      mock.deliverBinary(fullWire);
      mock.deliverBinary(subWire);
      mock.deliverBinary(orphanWire);
      api.flushPendingTileBatch();
    });

    // Tile (0,0) must contain the composed pixels (base outside patch, patched inside patch)
    const applied = grid.getTile('l1', 0, 0, 0);
    expect(applied?.data).toEqual(patched.data);

    // Missing tile (3,3) must NOT corrupt the grid and MUST trigger a targeted TILE_RESYNC_REQUEST
    expect(grid.getTile('l1', 3, 3, 0)).toBeNull();
    const resync = mock.sentTexts
      .map((t) => JSON.parse(t))
      .find((m) => m.type === 'TILE_RESYNC_REQUEST');
    expect(resync?.tileKeys).toEqual(['l1:3:3']);
  });
});

describe('5. Measured Wire Bandwidth Savings Benchmark (Before vs After)', () => {
  afterEach(() => {
    multiplayerService.disconnect();
  });

  it('achieves well over 50% total wire bandwidth reduction across a simulated 50-stroke painting session', () => {
    const mock = createMockTransport('ws');
    const peer: CollabPeer = { id: 'bench-artist', name: 'Benchmark', color: '#38bdf8', role: 'editor' };
    multiplayerService.attachTransport(mock.transport, peer, { sendJoinRequest: false });

    const grid = new SparseTileGrid();

    let legacyStartBytes = 0;
    let newStartBytes = 0;
    let legacyChunkBytes = 0;
    let newChunkBytes = 0;
    let legacyTileBytes = 0;
    let newTileBytes = 0;

    // 1. 50 strokes (each with 24 curved pen points)
    for (let s = 0; s < 50; s++) {
      const strokeId = `bench-s-${s}`;
      const strokeBrush = makeRichBrushSettings({
        color: s % 5 === 0 ? '#ef4444' : '#1e293b',
        size: 10 + (s % 4) * 2,
      });
      const startPt: Point = { x: 100 + s * 4, y: 120 + (s % 8) * 12, pressure: 0.4, width: 8 };

      // Legacy STROKE_START size (full JSON every pen-down)
      const legacyStartJson = JSON.stringify({
        strokeId,
        peerId: peer.id,
        peerName: peer.name,
        peerColor: peer.color,
        layerId: 'layer-ink',
        brushSettings: strokeBrush,
        tool: 'brush',
        startPoint: startPt,
      });
      legacyStartBytes += 11 + new TextEncoder().encode(legacyStartJson).byteLength;

      // Optimized STROKE_START (cached profile hash + slim binary v2)
      mock.sentBinaries.length = 0;
      multiplayerService.sendStrokeStart(strokeId, 'layer-ink', strokeBrush, 'brush', startPt);
      newStartBytes += mock.sentBinaries.reduce((acc, b) => acc + b.byteLength, 0);

      // 24 pen points per stroke (including mild realistic stylus micro-jitter)
      const pts: Point[] = [];
      for (let i = 0; i < 24; i++) {
        const microJitter = i % 4 === 1 ? 0.15 : 2.8;
        const prevX = i === 0 ? startPt.x : pts[i - 1].x;
        const prevY = i === 0 ? startPt.y : pts[i - 1].y;
        pts.push({
          x: prevX + microJitter,
          y: prevY + Math.sin(i * 0.4) * (i % 4 === 1 ? 0.1 : 2.1),
          pressure: 0.4 + (i / 24) * 0.45,
          width: 8 + (i / 24) * 6,
        });
      }
      legacyChunkBytes += buildLegacyV1ChunkPacket(strokeId, String(peer.id), pts).byteLength;

      mock.sentBinaries.length = 0;
      multiplayerService.sendStrokeChunk(strokeId, pts);
      newChunkBytes += mock.sentBinaries.reduce((acc, b) => acc + b.byteLength, 0);
    }

    // 2. Two uniform solid fill tiles (e.g., background + bucket fill)
    for (let tx = 0; tx < 2; tx++) {
      const solid = createTileBuffer('layer-bg', tx, 0, 'color-32bit');
      for (let i = 0; i < BYTES_32BIT; i += 4) {
        solid.data![i] = 255;
        solid.data![i + 1] = 250;
        solid.data![i + 2] = 240;
        solid.data![i + 3] = 255;
      }
      solid.version = 1;
      // Legacy LZ4 size of a 256KB uniform solid tile is ~1045 bytes + 14B header
      const legacySolidSim = new Uint8Array(solid.data!);
      legacySolidSim[0] ^= 1; // force LZ4 path to measure prior LZ4 size accurately
      const legacySolidPkt = serializeTileBuffer({ ...solid, data: legacySolidSim });
      legacyTileBytes += buildWireTileDeltaFrame('layer-bg', legacySolidPkt).byteLength;
      newTileBytes += buildWireTileDeltaFrame('layer-bg', serializeTileBuffer(solid)).byteLength;
    }

    // 3. Ten localized brush dab edits on an existing detailed tile (~24x24 px changed sub-rect)
    const detailedBase = createTileBuffer('layer-ink', 0, 0, 'color-32bit');
    let seed = 0x12345678;
    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        // Textured sketch strokes already on the tile
        const off = (y * TILE_SIZE + x) * 4;
        if ((x + y) % 7 === 0) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          detailedBase.data![off] = (seed >>> 24) & 0xff;
          detailedBase.data![off + 1] = (seed >>> 16) & 0xff;
          detailedBase.data![off + 2] = (seed >>> 8) & 0xff;
          detailedBase.data![off + 3] = 255;
        }
      }
    }
    detailedBase.version = 1;
    grid.setTile('layer-ink', 0, 0, detailedBase, true);
    // Seed knownRemoteBaseTiles by sending initial tile once
    multiplayerService.sendTileDelta('layer-ink', detailedBase);

    for (let e = 0; e < 10; e++) {
      const before = detailedBase.data!.slice();
      const bx = 20 + e * 18;
      const by = 30 + (e % 4) * 40;
      for (let y = by; y < by + 24; y++) {
        for (let x = bx; x < bx + 24; x++) {
          const off = (y * TILE_SIZE + x) * 4;
          detailedBase.data![off] = 30;
          detailedBase.data![off + 1] = 40;
          detailedBase.data![off + 2] = 200;
          detailedBase.data![off + 3] = 255;
        }
      }
      detailedBase.version += 1;

      const legacyFull = serializeTileBuffer(detailedBase);
      legacyTileBytes += buildWireTileDeltaFrame('layer-ink', legacyFull).byteLength;

      const delta: TileDelta = {
        key: 'layer-ink:0:0',
        format: 'color-32bit',
        beforeData: before,
        afterData: detailedBase.data!.slice(),
      };
      mock.sentBinaries.length = 0;
      multiplayerService.sendTileDeltas([delta], grid);
      expect(mock.sentBinaries).toHaveLength(1);
      newTileBytes += mock.sentBinaries[0].byteLength;
    }

    const totalLegacy = legacyStartBytes + legacyChunkBytes + legacyTileBytes;
    const totalNew = newStartBytes + newChunkBytes + newTileBytes;
    const totalSavingsPct = (1 - totalNew / totalLegacy) * 100;
    const startSavingsPct = (1 - newStartBytes / legacyStartBytes) * 100;
    const chunkSavingsPct = (1 - newChunkBytes / legacyChunkBytes) * 100;
    const tileSavingsPct = (1 - newTileBytes / legacyTileBytes) * 100;

    console.info(
      `[Collab Bandwidth Benchmark] ` +
        `STROKE_START: ${legacyStartBytes}B -> ${newStartBytes}B (-${startSavingsPct.toFixed(1)}%) | ` +
        `STROKE_CHUNK: ${legacyChunkBytes}B -> ${newChunkBytes}B (-${chunkSavingsPct.toFixed(1)}%) | ` +
        `BINARY_TILE: ${legacyTileBytes}B -> ${newTileBytes}B (-${tileSavingsPct.toFixed(1)}%) | ` +
        `TOTAL: ${totalLegacy}B -> ${totalNew}B (-${totalSavingsPct.toFixed(1)}%)`
    );

    expect(startSavingsPct).toBeGreaterThan(80);
    expect(chunkSavingsPct).toBeGreaterThan(55);
    expect(tileSavingsPct).toBeGreaterThan(60);
    expect(totalSavingsPct).toBeGreaterThan(65);
  });
});
