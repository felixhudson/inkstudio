/**
 * Deterministic remote stroke live-preview renderer.
 * Routes remote STROKE_START / STROKE_CHUNK packets through the exact same
 * StrokePipeline (Catmull-Rom + corner-snapping) and WebGL instanced brush engine
 * used locally, with hash-synchronized brush tip and texture assets.
 *
 * Optimizations:
 * - Buffers incoming STROKE_CHUNK points per active session and coalesces spline
 *   generation + GPU dab flushing into a single pass per requestAnimationFrame
 *   (with immediate synchronous flush when STROKE_FINISH arrives before the next frame).
 * - Tracks padded document-space dirty bounding boxes so dispose() and replayPreview()
 *   clear only the painted sub-region instead of full-canvas clearRect().
 * - Honors bounded viewport-cropped draft canvas transforms (`__draftDocRect` / `__draftScale`).
 *
 * Strictly for ephemeral live preview; authoritative raster state arrives via BINARY_TILE.
 */

import type {
  BrushSettings,
  CanvasColorMode,
  LayerItem,
  Point,
  ToolType,
} from '../types/editor';
import type { BrushAssetRefs } from '../types/multiplayer';
import { get2DContext, getGpu2DContext } from '../utils/canvasUtils';
import { enforceColorMode } from '../utils/colorUtils';
import {
  hydrateBrushSettingsFromHashes,
  onBrushAssetReady,
} from '../utils/brushAssetSync';
import { peerIdEquals } from '../utils/collabPermissions';
import { StrokePipeline } from './StrokePipeline';
import {
  BrushRenderOptions,
  buildBrushRenderOptions,
  canUseWebGlForBrush,
  drawBrushCubicBezierSegment,
  drawBrushDot,
  flushGpuDabs,
} from './BrushEngine';
import type { GpuDab } from './WebGlBrushEngine';
import type { CubicBezierSegment } from './SplineGenerator';
import type { RemoteDraftCanvasElement } from './RemoteDraftCanvasManager';

export interface RemoteStrokeSessionOptions {
  strokeId: string;
  peerId: string | number;
  layerId: string;
  tool: ToolType;
  brushSettings: BrushSettings;
  brushAssetRefs?: BrushAssetRefs;
  startPoint: Point;
  colorMode: CanvasColorMode;
  targetLayer?: LayerItem;
  onRequestAsset?: (hash: string) => void;
}

export interface RemoteStrokeDirtyBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface RemoteAppliedTileRef {
  tileKey: string;
  senderId?: string | number;
}

export const REMOTE_STROKE_COMMIT_FALLBACK_TIMEOUT_MS = 1500;

const MAX_PREVIEW_POINTS_BUFFER = 4096;

function acquirePreview2DContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  return getGpu2DContext(canvas) ?? get2DContext(canvas);
}

export class RemoteStrokeSession {
  public readonly strokeId: string;
  public readonly peerId: string | number;
  public readonly layerId: string;
  public readonly tool: ToolType;

  private readonly pipeline = new StrokePipeline();
  private readonly rawBrushSettings: BrushSettings;
  private readonly brushAssetRefs?: BrushAssetRefs;
  private readonly colorMode: CanvasColorMode;
  private readonly isMonochrome: boolean;
  private readonly isEraser: boolean;
  private readonly isBgEraser: boolean;

  private brushSettings: BrushSettings;
  private points: Point[];
  private pendingPoints: Point[] = [];
  private pendingRafId: number | null = null;
  private activeDraftCanvas: HTMLCanvasElement | undefined;
  private getDraftCanvasFn?: () => HTMLCanvasElement | undefined;

  private stampRemainderDist = 0;
  private strokeTotalDistance = 0;
  private lastProcessedPoint: Point;
  private dabCounter = { count: 0 };
  private gpuBatch: GpuDab[] = [];
  private assetUnsubscribers: Array<() => void> = [];
  private disposed = false;

  // Zero-flicker stroke-to-tile commit handoff state
  private awaitingTileCommit = false;
  private expectedTileCount = 0;
  private appliedTileKeys: Set<string> = new Set();
  private handoffFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private handoffOnComplete?: () => void;

  // Document-space painted dirty bounding box for surgical dirty-rect clearing
  private dirtyMinX = Infinity;
  private dirtyMinY = Infinity;
  private dirtyMaxX = -Infinity;
  private dirtyMaxY = -Infinity;

  constructor(opts: RemoteStrokeSessionOptions) {
    this.strokeId = opts.strokeId;
    this.peerId = opts.peerId;
    this.layerId = opts.layerId;
    this.tool = opts.tool;
    this.rawBrushSettings = opts.brushSettings;
    this.brushAssetRefs = opts.brushAssetRefs;
    this.colorMode = opts.colorMode;
    this.isEraser = opts.tool === 'eraser';
    this.isBgEraser =
      this.isEraser &&
      (opts.layerId === 'layer-bg' || opts.layerId.startsWith('layer-bg'));
    this.isMonochrome =
      !opts.layerId.startsWith('layer-bg') &&
      (opts.colorMode === 'monochrome' ||
        opts.targetLayer?.expressionColor === 'monochrome');

    const { hydrated, missingHashes } = hydrateBrushSettingsFromHashes(
      opts.brushSettings,
      opts.brushAssetRefs
    );
    this.brushSettings = hydrated;
    this.points = [opts.startPoint];
    this.lastProcessedPoint = opts.startPoint;

    if (opts.onRequestAsset) {
      for (const hash of missingHashes) {
        opts.onRequestAsset(hash);
      }
    }
  }

  public getBrushSettings(): BrushSettings {
    return this.brushSettings;
  }

  public getPoints(): readonly Point[] {
    return this.points;
  }

  public getPendingCount(): number {
    return this.pendingPoints.length;
  }

  public isDisposed(): boolean {
    return this.disposed;
  }

  public isAwaitingTileCommit(): boolean {
    return this.awaitingTileCommit && !this.disposed;
  }

  public getAppliedTileCount(): number {
    return this.appliedTileKeys.size;
  }

  public recordAppliedTiles(tiles: ReadonlyArray<RemoteAppliedTileRef>): void {
    if (this.disposed) return;
    for (let i = 0; i < tiles.length; i++) {
      const entry = tiles[i];
      if (
        entry.senderId !== undefined &&
        entry.senderId !== null &&
        !peerIdEquals(entry.senderId, this.peerId)
      ) {
        continue;
      }
      this.appliedTileKeys.add(entry.tileKey);
    }
  }

  public isTileCommitSatisfied(expectedTileCount: number, hasPendingLayerTiles: boolean): boolean {
    return this.appliedTileKeys.size >= Math.max(1, expectedTileCount) && !hasPendingLayerTiles;
  }

  private clearHandoffTimer(): void {
    if (this.handoffFallbackTimer !== null) {
      clearTimeout(this.handoffFallbackTimer);
      this.handoffFallbackTimer = null;
    }
  }

  /**
   * Keeps the live preview visible after STROKE_FINISH until the authoritative
   * BINARY_TILE batch is applied to SparseTileGrid and presented, guarded by a
   * safe fallback timeout so stale previews can never get stuck on disconnect/drop.
   */
  public beginTileCommitHandoff(
    expectedTileCount: number,
    onComplete: () => void,
    fallbackTimeoutMs: number = REMOTE_STROKE_COMMIT_FALLBACK_TIMEOUT_MS
  ): void {
    if (this.disposed) {
      onComplete();
      return;
    }
    this.clearHandoffTimer();
    this.awaitingTileCommit = true;
    this.expectedTileCount = Math.max(1, Math.floor(expectedTileCount));
    this.handoffOnComplete = onComplete;
    this.handoffFallbackTimer = setTimeout(() => {
      this.handoffFallbackTimer = null;
      if (this.disposed || !this.awaitingTileCommit) return;
      const cb = this.handoffOnComplete;
      this.handoffOnComplete = undefined;
      this.awaitingTileCommit = false;
      cb?.();
    }, fallbackTimeoutMs);
  }

  /**
   * Called after a per-frame BINARY_TILE batch for this session's layer has been
   * applied to SparseTileGrid and presented via `notifyChange`. Disposes the held
   * preview once the stroke's expected tiles have landed.
   */
  public notifyTilesPresented(
    tiles: ReadonlyArray<RemoteAppliedTileRef>,
    hasPendingLayerTiles: boolean
  ): boolean {
    if (this.disposed) return false;
    this.recordAppliedTiles(tiles);
    if (!this.awaitingTileCommit) return false;
    if (this.appliedTileKeys.size >= this.expectedTileCount && !hasPendingLayerTiles) {
      this.clearHandoffTimer();
      const cb = this.handoffOnComplete;
      this.handoffOnComplete = undefined;
      this.awaitingTileCommit = false;
      cb?.();
      return true;
    }
    return false;
  }

  public getDirtyBounds(): RemoteStrokeDirtyBounds | null {
    if (!Number.isFinite(this.dirtyMinX) || !Number.isFinite(this.dirtyMaxX)) {
      return null;
    }
    return {
      minX: this.dirtyMinX,
      minY: this.dirtyMinY,
      maxX: this.dirtyMaxX,
      maxY: this.dirtyMaxY,
    };
  }

  private resetDirtyBounds(): void {
    this.dirtyMinX = Infinity;
    this.dirtyMinY = Infinity;
    this.dirtyMaxX = -Infinity;
    this.dirtyMaxY = -Infinity;
  }

  private computeStrokePadExtra(): number {
    const bs = this.brushSettings;
    const strokeHardness = this.isMonochrome ? 1.0 : bs.hardness ?? 1.0;
    const scatterFactor = Math.max(0, bs.dynamics?.scatter ?? 0);
    const baseSize = bs.size || 10;
    const blurMargin = (1 - strokeHardness) * (baseSize * 1.5);
    return Math.ceil(baseSize * (1.8 + scatterFactor * 2) + blurMargin + 24);
  }

  private expandDirtyBounds(x: number, y: number, radius: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius)) return;
    const r = Math.max(1, radius);
    if (x - r < this.dirtyMinX) this.dirtyMinX = x - r;
    if (y - r < this.dirtyMinY) this.dirtyMinY = y - r;
    if (x + r > this.dirtyMaxX) this.dirtyMaxX = x + r;
    if (y + r > this.dirtyMaxY) this.dirtyMaxY = y + r;
  }

  private expandDirtyBoundsForDabs(dabs: readonly GpuDab[]): void {
    for (let i = 0; i < dabs.length; i++) {
      const d = dabs[i];
      const r = Math.max(d.width, d.height) * 0.75 + 6;
      this.expandDirtyBounds(d.x, d.y, r);
    }
  }

  private resolvePreviewColor(): string {
    if (this.isBgEraser) return '#ffffff';
    if (this.isEraser || this.brushSettings.isTransparentInk) return '#ffffff';
    return enforceColorMode(
      this.brushSettings.color,
      this.isMonochrome ? 'monochrome' : this.colorMode
    );
  }

  private resolvePreviewOpacity(): number {
    const baseOpacity = Math.max(0, Math.min(1, this.brushSettings.opacity ?? 1.0));
    if ((this.isEraser && !this.isBgEraser) || this.brushSettings.isTransparentInk) {
      return Math.min(0.45, baseOpacity * 0.45);
    }
    return baseOpacity;
  }

  private buildPreviewRenderOptions(): BrushRenderOptions {
    const bs = this.brushSettings;
    const strokeHardness = this.isMonochrome ? 1.0 : bs.hardness ?? 1.0;
    const strokeFlow = this.isMonochrome ? 1.0 : bs.flow ?? 1.0;
    const strokeSpacing = bs.spacing ?? 0.08;
    const effectiveAA = this.isMonochrome
      ? (bs.antiAlias ?? 2) !== 0 && bs.useGpu !== false
        ? bs.antiAlias ?? 2
        : 0
      : bs.antiAlias;

    const effectiveOpacitySensor =
      bs.opacitySensor ??
      (bs.usePressure && !this.isMonochrome && !this.isEraser && strokeFlow < 0.99
        ? { usePressure: true, pressureMin: 0.2 }
        : undefined);

    return buildBrushRenderOptions(bs, {
      opacity: 1.0, // Isolated pass; stroke opacity applied to peer draft canvas element
      flow: strokeFlow,
      spacing: strokeSpacing,
      hardness: strokeHardness,
      antiAlias: effectiveAA,
      opacitySensor: effectiveOpacitySensor,
      wetEdge: 0,
      colorMixing: false,
      isEraser: false,
      isBgEraser: false,
      alphaLocked: false,
      isTransparentInk: false,
      useGpu: bs.useGpu !== false,
      currentStrokeDist: this.strokeTotalDistance,
    });
  }

  private applyCanvasTransform(
    ctx: CanvasRenderingContext2D,
    draftCanvas: HTMLCanvasElement
  ): void {
    const draft = draftCanvas as RemoteDraftCanvasElement;
    const scale = draft.__draftScale ?? 1.0;
    const docRect = draft.__draftDocRect;

    if (docRect && typeof ctx.setTransform === 'function') {
      ctx.setTransform(scale, 0, 0, scale, -docRect.x * scale, -docRect.y * scale);
    } else if (scale !== 1.0 && typeof ctx.setTransform === 'function') {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    } else if (typeof ctx.resetTransform === 'function') {
      ctx.resetTransform();
    }

    const docBounds = draft.__draftDocBounds;
    if (
      docBounds &&
      docBounds.width > 0 &&
      docBounds.height > 0 &&
      typeof ctx.beginPath === 'function' &&
      typeof ctx.rect === 'function' &&
      typeof ctx.clip === 'function'
    ) {
      ctx.beginPath();
      ctx.rect(0, 0, docBounds.width, docBounds.height);
      ctx.clip();
    }
  }

  private clearDirtyRegion(draftCanvas: HTMLCanvasElement | undefined): void {
    if (!draftCanvas || !Number.isFinite(this.dirtyMinX) || !Number.isFinite(this.dirtyMaxX)) {
      return;
    }
    if (draftCanvas.width <= 0 || draftCanvas.height <= 0) return;

    const ctx = acquirePreview2DContext(draftCanvas);
    if (!ctx) return;

    const draft = draftCanvas as RemoteDraftCanvasElement;
    const scale = draft.__draftScale ?? 1.0;
    const docRect = draft.__draftDocRect;
    const originX = docRect ? docRect.x : 0;
    const originY = docRect ? docRect.y : 0;

    const px0 = Math.max(0, Math.floor((this.dirtyMinX - originX) * scale) - 2);
    const py0 = Math.max(0, Math.floor((this.dirtyMinY - originY) * scale) - 2);
    const px1 = Math.min(draftCanvas.width, Math.ceil((this.dirtyMaxX - originX) * scale) + 2);
    const py1 = Math.min(draftCanvas.height, Math.ceil((this.dirtyMaxY - originY) * scale) + 2);

    if (px1 > px0 && py1 > py0) {
      ctx.save?.();
      ctx.resetTransform?.();
      ctx.clearRect(px0, py0, px1 - px0, py1 - py0);
      ctx.restore?.();
    }
  }

  private cancelScheduledFlush(): void {
    if (this.pendingRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.pendingRafId);
      }
      this.pendingRafId = null;
    }
  }

  private bindAssetWatchers(getDraftCanvas: () => HTMLCanvasElement | undefined): void {
    this.clearAssetWatchers();
    if (!this.brushAssetRefs) return;

    const { missingHashes, pendingHashes } = hydrateBrushSettingsFromHashes(
      this.rawBrushSettings,
      this.brushAssetRefs
    );
    const watched = new Set<string>([...missingHashes, ...pendingHashes]);
    for (const hash of watched) {
      const unsub = onBrushAssetReady(hash, () => {
        if (this.disposed) return;
        const { hydrated } = hydrateBrushSettingsFromHashes(
          this.rawBrushSettings,
          this.brushAssetRefs
        );
        this.brushSettings = hydrated;
        const canvas = getDraftCanvas();
        if (canvas) {
          this.replayPreview(canvas);
        }
      });
      this.assetUnsubscribers.push(unsub);
    }
  }

  private clearAssetWatchers(): void {
    for (const unsub of this.assetUnsubscribers) {
      unsub();
    }
    this.assetUnsubscribers.length = 0;
  }

  private resetPipelineState(startPoint: Point, strokeColor: string): void {
    const bs = this.brushSettings;
    this.pipeline.beginStroke({
      stabilizerLevel: 0, // Incoming points are already stabilized by sender StrokePipeline
      sharpCorners: bs.sharpCorners !== false,
      brushSize: bs.size,
      color: strokeColor,
    });

    const padExtra = this.computeStrokePadExtra();
    this.pipeline.seedKnot(
      startPoint.x,
      startPoint.y,
      startPoint.pressure,
      startPoint.width,
      startPoint.tiltX ?? 0,
      startPoint.tiltY ?? 0,
      startPoint.twist ?? 0,
      startPoint.timestamp ?? 0,
      padExtra
    );

    this.lastProcessedPoint = startPoint;
    this.dabCounter.count = 0;
    this.strokeTotalDistance = 0;
    this.stampRemainderDist = bs.customTipImage
      ? Math.max(0.15, startPoint.width * (bs.spacing ?? 0.07))
      : Math.max(0.12, startPoint.width * (bs.spacing ?? 0.08));
  }

  private resolveTargetCanvas(override?: HTMLCanvasElement): HTMLCanvasElement | undefined {
    return override ?? this.getDraftCanvasFn?.() ?? this.activeDraftCanvas;
  }

  public start(
    draftCanvas: HTMLCanvasElement | undefined,
    getDraftCanvas?: () => HTMLCanvasElement | undefined
  ): void {
    if (this.disposed) return;
    if (draftCanvas) {
      this.activeDraftCanvas = draftCanvas;
    }
    if (getDraftCanvas) {
      this.getDraftCanvasFn = getDraftCanvas;
      this.bindAssetWatchers(getDraftCanvas);
    }

    this.cancelScheduledFlush();
    this.pendingPoints.length = 0;
    this.resetDirtyBounds();

    const startPoint = this.points[0];
    const strokeColor = this.resolvePreviewColor();
    this.resetPipelineState(startPoint, strokeColor);

    if (!draftCanvas) return;
    const ctx = acquirePreview2DContext(draftCanvas);
    if (!ctx) return;

    draftCanvas.style.opacity = String(this.resolvePreviewOpacity());

    const opts = this.buildPreviewRenderOptions();
    const useGpu = canUseWebGlForBrush(opts);
    const padExtra = this.computeStrokePadExtra();
    this.gpuBatch.length = 0;

    ctx.save?.();
    this.applyCanvasTransform(ctx, draftCanvas);

    drawBrushDot(ctx, startPoint, strokeColor, opts, useGpu ? this.gpuBatch : undefined);
    this.expandDirtyBounds(
      startPoint.x,
      startPoint.y,
      Math.max(startPoint.width, this.brushSettings.size || 10) * 0.5 + padExtra
    );

    if (useGpu && this.gpuBatch.length > 0) {
      this.expandDirtyBoundsForDabs(this.gpuBatch);
      if (!flushGpuDabs(ctx, this.gpuBatch, strokeColor, opts)) {
        drawBrushDot(ctx, startPoint, strokeColor, opts);
      }
      this.gpuBatch.length = 0;
    }

    ctx.restore?.();
  }

  /**
   * Buffers incoming STROKE_CHUNK points and schedules a single rAF-coalesced render flush.
   * Multiple network chunks arriving within one animation frame execute only one GPU flush.
   */
  public appendChunk(
    incomingPoints: Point[],
    draftCanvas: HTMLCanvasElement | undefined
  ): void {
    if (this.disposed || incomingPoints.length === 0) return;

    if (draftCanvas) {
      this.activeDraftCanvas = draftCanvas;
    }

    for (let i = 0; i < incomingPoints.length; i++) {
      const pt = incomingPoints[i];
      if (this.points.length < MAX_PREVIEW_POINTS_BUFFER) {
        this.points.push(pt);
      }
      this.pendingPoints.push(pt);
    }

    if (typeof requestAnimationFrame === 'function') {
      if (this.pendingRafId === null) {
        this.pendingRafId = requestAnimationFrame(() => {
          this.pendingRafId = null;
          this.flush();
        });
      }
    } else {
      // Headless Node environment without rAF: flush synchronously so no timer leaks
      this.flush(draftCanvas);
    }
  }

  /**
   * Immediately flushes all buffered STROKE_CHUNK points through StrokePipeline and performs
   * a single GPU dab batch flush (cancelling any pending rAF). Called both by the rAF callback
   * and synchronously when STROKE_FINISH arrives before the next animation frame.
   */
  public flush(draftCanvasOverride?: HTMLCanvasElement): void {
    this.cancelScheduledFlush();
    if (this.disposed || this.pendingPoints.length === 0) return;

    const batch = this.pendingPoints.splice(0, this.pendingPoints.length);
    const draftCanvas = this.resolveTargetCanvas(draftCanvasOverride);
    this.renderPointBatch(batch, draftCanvas);
  }

  /**
   * Finalizes the live preview when STROKE_FINISH arrives, guaranteeing an immediate flush
   * of any buffered points (plus an optional distinct endPoint) before disposal.
   */
  public finish(draftCanvasOverride?: HTMLCanvasElement, endPoint?: Point): void {
    if (this.disposed) return;
    if (draftCanvasOverride) {
      this.activeDraftCanvas = draftCanvasOverride;
    }
    if (endPoint && Number.isFinite(endPoint.x) && Number.isFinite(endPoint.y)) {
      const last = this.points[this.points.length - 1];
      const isDistinct =
        !last || Math.hypot(endPoint.x - last.x, endPoint.y - last.y) > 0.25;
      if (isDistinct) {
        if (this.points.length < MAX_PREVIEW_POINTS_BUFFER) {
          this.points.push(endPoint);
        }
        this.pendingPoints.push(endPoint);
      }
    }
    this.flush(draftCanvasOverride);
  }

  private renderPointBatch(
    batch: readonly Point[],
    draftCanvas: HTMLCanvasElement | undefined
  ): void {
    if (batch.length === 0) return;

    const ctx = draftCanvas ? acquirePreview2DContext(draftCanvas) : null;
    const strokeColor = this.resolvePreviewColor();
    const opts = this.buildPreviewRenderOptions();
    const useGpu = canUseWebGlForBrush(opts);
    const padExtra = this.computeStrokePadExtra();
    const baseSize = this.brushSettings.size || 10;

    this.gpuBatch.length = 0;
    const emittedSegments: CubicBezierSegment[] = [];
    const preRemainder = this.stampRemainderDist;
    const preDabCount = this.dabCounter.count;

    if (ctx && draftCanvas) {
      ctx.save?.();
      this.applyCanvasTransform(ctx, draftCanvas);
    }

    for (let i = 0; i < batch.length; i++) {
      const pt = batch[i];
      if (this.lastProcessedPoint) {
        this.strokeTotalDistance += Math.hypot(
          pt.x - this.lastProcessedPoint.x,
          pt.y - this.lastProcessedPoint.y
        );
      }
      this.lastProcessedPoint = pt;
      opts.currentStrokeDist = this.strokeTotalDistance;

      this.pipeline.pushStabilizedKnot(
        pt.x,
        pt.y,
        pt.pressure,
        pt.width,
        pt.tiltX ?? 0,
        pt.tiltY ?? 0,
        pt.twist ?? 0,
        pt.timestamp ?? 0,
        Boolean(pt.isCorner),
        padExtra,
        (seg) => {
          if (!ctx) return;
          const segRad = Math.max(seg.p0.width, seg.p3.width, baseSize) * 0.5 + padExtra;
          this.expandDirtyBounds(seg.p0.x, seg.p0.y, segRad);
          this.expandDirtyBounds(seg.c1.x, seg.c1.y, segRad);
          this.expandDirtyBounds(seg.c2.x, seg.c2.y, segRad);
          this.expandDirtyBounds(seg.p3.x, seg.p3.y, segRad);

          if (useGpu) {
            emittedSegments.push({
              p0: { ...seg.p0 },
              c1: { ...seg.c1 },
              c2: { ...seg.c2 },
              p3: { ...seg.p3 },
            });
          }
          this.stampRemainderDist = drawBrushCubicBezierSegment(
            ctx,
            seg.p0,
            seg.c1,
            seg.c2,
            seg.p3,
            strokeColor,
            opts,
            this.stampRemainderDist,
            this.dabCounter,
            useGpu ? this.gpuBatch : undefined
          );
        }
      );
    }

    if (ctx && useGpu && this.gpuBatch.length > 0) {
      this.expandDirtyBoundsForDabs(this.gpuBatch);
      if (!flushGpuDabs(ctx, this.gpuBatch, strokeColor, opts)) {
        // Fallback replay of failed GPU batch preserving exact dab counter & remainder
        this.stampRemainderDist = preRemainder;
        this.dabCounter.count = preDabCount;
        for (let i = 0; i < emittedSegments.length; i++) {
          const seg = emittedSegments[i];
          this.stampRemainderDist = drawBrushCubicBezierSegment(
            ctx,
            seg.p0,
            seg.c1,
            seg.c2,
            seg.p3,
            strokeColor,
            opts,
            this.stampRemainderDist,
            this.dabCounter
          );
        }
      }
      this.gpuBatch.length = 0;
    }

    if (ctx && draftCanvas) {
      ctx.restore?.();
    }
  }

  /**
   * Re-renders buffered live preview points through StrokePipeline + WebGL after a hash-synced
   * brush tip or texture asset finishes decoding mid-stroke, or after a viewport recrop.
   */
  public replayPreview(draftCanvas: HTMLCanvasElement): void {
    if (this.disposed || this.points.length === 0) return;

    this.cancelScheduledFlush();
    this.pendingPoints.length = 0;
    this.activeDraftCanvas = draftCanvas;

    // Clear only the previously painted dirty bounds before replaying
    this.clearDirtyRegion(draftCanvas);
    this.resetDirtyBounds();

    const startPoint = this.points[0];
    const strokeColor = this.resolvePreviewColor();
    this.resetPipelineState(startPoint, strokeColor);

    const ctx = acquirePreview2DContext(draftCanvas);
    if (!ctx) return;

    draftCanvas.style.opacity = String(this.resolvePreviewOpacity());

    const opts = this.buildPreviewRenderOptions();
    const useGpu = canUseWebGlForBrush(opts);
    const padExtra = this.computeStrokePadExtra();
    const baseSize = this.brushSettings.size || 10;
    this.gpuBatch.length = 0;
    const emittedSegments: CubicBezierSegment[] = [];
    const preRemainder = this.stampRemainderDist;
    const preDabCount = this.dabCounter.count;

    ctx.save?.();
    this.applyCanvasTransform(ctx, draftCanvas);

    drawBrushDot(ctx, startPoint, strokeColor, opts, useGpu ? this.gpuBatch : undefined);
    this.expandDirtyBounds(
      startPoint.x,
      startPoint.y,
      Math.max(startPoint.width, baseSize) * 0.5 + padExtra
    );

    for (let i = 1; i < this.points.length; i++) {
      const pt = this.points[i];
      this.strokeTotalDistance += Math.hypot(
        pt.x - this.lastProcessedPoint.x,
        pt.y - this.lastProcessedPoint.y
      );
      this.lastProcessedPoint = pt;
      opts.currentStrokeDist = this.strokeTotalDistance;

      this.pipeline.pushStabilizedKnot(
        pt.x,
        pt.y,
        pt.pressure,
        pt.width,
        pt.tiltX ?? 0,
        pt.tiltY ?? 0,
        pt.twist ?? 0,
        pt.timestamp ?? 0,
        Boolean(pt.isCorner),
        padExtra,
        (seg) => {
          const segRad = Math.max(seg.p0.width, seg.p3.width, baseSize) * 0.5 + padExtra;
          this.expandDirtyBounds(seg.p0.x, seg.p0.y, segRad);
          this.expandDirtyBounds(seg.c1.x, seg.c1.y, segRad);
          this.expandDirtyBounds(seg.c2.x, seg.c2.y, segRad);
          this.expandDirtyBounds(seg.p3.x, seg.p3.y, segRad);

          if (useGpu) {
            emittedSegments.push({
              p0: { ...seg.p0 },
              c1: { ...seg.c1 },
              c2: { ...seg.c2 },
              p3: { ...seg.p3 },
            });
          }
          this.stampRemainderDist = drawBrushCubicBezierSegment(
            ctx,
            seg.p0,
            seg.c1,
            seg.c2,
            seg.p3,
            strokeColor,
            opts,
            this.stampRemainderDist,
            this.dabCounter,
            useGpu ? this.gpuBatch : undefined
          );
        }
      );
    }

    if (useGpu && this.gpuBatch.length > 0) {
      this.expandDirtyBoundsForDabs(this.gpuBatch);
      if (!flushGpuDabs(ctx, this.gpuBatch, strokeColor, opts)) {
        drawBrushDot(ctx, startPoint, strokeColor, opts);
        this.stampRemainderDist = preRemainder;
        this.dabCounter.count = preDabCount;
        for (let i = 0; i < emittedSegments.length; i++) {
          const seg = emittedSegments[i];
          this.stampRemainderDist = drawBrushCubicBezierSegment(
            ctx,
            seg.p0,
            seg.c1,
            seg.c2,
            seg.p3,
            strokeColor,
            opts,
            this.stampRemainderDist,
            this.dabCounter
          );
        }
      }
      this.gpuBatch.length = 0;
    }

    ctx.restore?.();
  }

  public dispose(draftCanvas?: HTMLCanvasElement): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearHandoffTimer();
    this.awaitingTileCommit = false;
    this.handoffOnComplete = undefined;
    this.appliedTileKeys.clear();
    this.cancelScheduledFlush();
    this.clearAssetWatchers();
    this.pipeline.abortStroke();
    this.pendingPoints.length = 0;
    this.gpuBatch.length = 0;
    this.points.length = 0;

    const targetCanvas = draftCanvas ?? this.activeDraftCanvas;
    if (targetCanvas) {
      this.clearDirtyRegion(targetCanvas);
      targetCanvas.style.opacity = '';
    }
    this.resetDirtyBounds();
    this.activeDraftCanvas = undefined;
    this.getDraftCanvasFn = undefined;
  }
}
