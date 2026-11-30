import type { CanvasDimensions } from '../types/editor';
import { getVisibleCanvasBounds } from '../utils/canvasUtils';
import { performanceManager, resolveEffectiveDpr } from '../utils/performanceManager';

/**
 * Maximum backing-store dimension (width or height) in pixels for any remote peer live-preview
 * draft canvas. Caps worst-case memory to 2048 × 2048 × 4 = 16 MB per actively drawing peer
 * (versus 278 MB on a 600 DPI 7016×9921 page or GPU allocation failure on 800×50000 Webtoons).
 */
export const MAX_REMOTE_DRAFT_DIM = 2048;

const MAX_IDLE_RECYCLE_POOL = 4;
const DEFAULT_SCREEN_MARGIN_PX = 160;

export interface RemoteDraftDocRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RemoteDraftCanvasElement extends HTMLCanvasElement {
  __draftDocRect?: RemoteDraftDocRect;
  __draftScale?: number;
  __draftDocBounds?: { width: number; height: number };
}

export interface RemoteDraftCameraState {
  pan: { x: number; y: number };
  zoom: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
}

export interface RemoteDraftViewportRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface ComputeRemoteDraftSurfaceParams {
  dimensions: CanvasDimensions;
  viewportRect?: RemoteDraftViewportRect | null;
  camera?: RemoteDraftCameraState | null;
  dpr?: number;
  maxDim?: number;
  marginDocPx?: number;
}

export interface RemoteDraftSurfaceSpec {
  /** Document-space rectangle covered by this backing surface. */
  docRect: RemoteDraftDocRect;
  /** Backing pixels per document pixel (always <= 1.0). */
  draftScale: number;
  /** Backing <canvas> pixel width (1..maxDim). */
  surfaceW: number;
  /** Backing <canvas> pixel height (1..maxDim). */
  surfaceH: number;
  /** Unpadded visible document bounds intersecting the document (for recrop hysteresis). */
  coreVisibleRect?: RemoteDraftDocRect;
}

function resolveDefaultDpr(): number {
  if (typeof window === 'undefined') return 1;
  const rawDpr = window.devicePixelRatio || 1;
  try {
    return resolveEffectiveDpr(rawDpr, performanceManager.getConfig().viewportResolutionScale);
  } catch {
    return Math.max(1, Math.min(2, rawDpr));
  }
}

/**
 * Computes a viewport-cropped, GPU-bounded backing-store specification modeled after the local
 * draft canvas (`__draftDocRect` / `__draftScale`).
 *
 * Alignment invariant:
 *   `docRect.width === surfaceW / draftScale` and `docRect.height === surfaceH / draftScale`.
 * When the canvas renders with:
 *   `ctx.setTransform(draftScale, 0, 0, draftScale, -docRect.x * draftScale, -docRect.y * draftScale)`
 * and mounts inside the document-space artboard at:
 *   `transform: translate3d(docRect.x, docRect.y, 0); width: docRect.width; height: docRect.height`
 * every backing pixel `(u, v)` maps with exact floating-point fidelity to document pixel
 * `(docRect.x + u / draftScale, docRect.y + v / draftScale)` across any zoom, pan, rotation,
 * view flip, and canvas size (including canvases larger than 16384 px).
 */
export function computeRemoteDraftSurfaceSpec(
  params: ComputeRemoteDraftSurfaceParams
): RemoteDraftSurfaceSpec {
  const docW = Math.max(1, Math.round(params.dimensions.width || 1));
  const docH = Math.max(1, Math.round(params.dimensions.height || 1));
  const dims: CanvasDimensions = { width: docW, height: docH, dpi: params.dimensions.dpi };
  const cap = Math.max(64, Math.min(MAX_REMOTE_DRAFT_DIM, Math.round(params.maxDim ?? MAX_REMOTE_DRAFT_DIM)));
  const camera = params.camera ?? null;
  const safeZoom = Math.max(0.01, camera?.zoom || 1);
  const dpr = Math.max(0.5, Math.min(2, params.dpr ?? resolveDefaultDpr()));

  let visMinX = 0;
  let visMinY = 0;
  let visW = docW;
  let visH = docH;
  let coreVisibleRect: RemoteDraftDocRect | undefined;

  const vRect = params.viewportRect;
  if (vRect && vRect.width > 0 && vRect.height > 0 && camera) {
    const docMargin =
      params.marginDocPx ?? Math.max(128, Math.ceil(DEFAULT_SCREEN_MARGIN_PX / safeZoom));
    const padded = getVisibleCanvasBounds(
      vRect as DOMRect,
      camera.pan,
      safeZoom,
      camera.rotation,
      dims,
      docMargin,
      camera.flipX,
      camera.flipY
    );
    const core = getVisibleCanvasBounds(
      vRect as DOMRect,
      camera.pan,
      safeZoom,
      camera.rotation,
      dims,
      0,
      camera.flipX,
      camera.flipY
    );

    if (core.maxX > core.minX && core.maxY > core.minY) {
      coreVisibleRect = {
        x: core.minX,
        y: core.minY,
        width: core.maxX - core.minX,
        height: core.maxY - core.minY,
      };
    }

    if (padded.maxX > padded.minX && padded.maxY > padded.minY) {
      visMinX = padded.minX;
      visMinY = padded.minY;
      visW = Math.max(1, padded.maxX - visMinX);
      visH = Math.max(1, padded.maxY - visMinY);
    } else {
      // Document is currently panned completely outside the viewport: allocate a 1×1 placeholder
      return {
        docRect: { x: 0, y: 0, width: 1, height: 1 },
        draftScale: 1,
        surfaceW: 1,
        surfaceH: 1,
        coreVisibleRect,
      };
    }
  }

  const maxDimScale = cap / Math.max(visW, visH);
  const screenMatchedScale = camera ? Math.max(0.02, safeZoom * dpr * 1.15) : 1.0;

  // Snap to crisp 1:1 native resolution whenever screenMatchedScale is near 1.0 and fits in cap
  const rawScale =
    screenMatchedScale >= 0.85 && maxDimScale >= 1.0
      ? 1.0
      : Math.min(1.0, screenMatchedScale, maxDimScale);
  const draftScale = Math.max(1e-4, rawScale);

  const surfaceW = Math.max(1, Math.min(cap, Math.ceil(visW * draftScale)));
  const surfaceH = Math.max(1, Math.min(cap, Math.ceil(visH * draftScale)));

  // Maintain exact surface-to-document aspect ratio even if clamping hits `cap`
  const effectiveScale = Math.min(draftScale, surfaceW / visW, surfaceH / visH);
  const finalScale = Math.max(1e-4, Math.min(1.0, effectiveScale));

  return {
    docRect: {
      x: visMinX,
      y: visMinY,
      width: surfaceW / finalScale,
      height: surfaceH / finalScale,
    },
    draftScale: finalScale,
    surfaceW,
    surfaceH,
    coreVisibleRect,
  };
}

/**
 * Returns true if an active remote peer draft surface must be re-cropped or rescaled
 * because the user panned past its padded document rect or zoomed significantly.
 */
export function shouldReconfigureRemoteDraftSurface(
  canvas: RemoteDraftCanvasElement,
  nextSpec: RemoteDraftSurfaceSpec
): boolean {
  const curRect = canvas.__draftDocRect;
  const curScale = canvas.__draftScale;
  if (!curRect || !curScale || canvas.width <= 0 || canvas.height <= 0) {
    return true;
  }

  // Significant zoom/resolution shift
  if (nextSpec.draftScale > curScale * 1.35 || nextSpec.draftScale < curScale * 0.6) {
    return true;
  }

  // Visible viewport moved outside the currently backed padded rect
  const core = nextSpec.coreVisibleRect;
  if (core) {
    const curRight = curRect.x + curRect.width;
    const curBottom = curRect.y + curRect.height;
    const coreRight = core.x + core.width;
    const coreBottom = core.y + core.height;
    if (
      core.x < curRect.x - 1 ||
      core.y < curRect.y - 1 ||
      coreRight > curRight + 1 ||
      coreBottom > curBottom + 1
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Imperative manager for lazy, viewport-cropped, GPU-bounded remote peer stroke draft canvases.
 *
 * - Idle peers hold 0 DOM `<canvas>` elements and 0 bytes of GPU/RAM backing store.
 * - Active drawing peers allocate a single bounded surface (<= 2048×2048) positioned in
 *   document coordinates inside the artboard overlay container.
 * - Finished/departed peers immediately shrink their backing store to 0×0 and detach from DOM.
 */
export class RemoteDraftCanvasManager {
  private container: HTMLDivElement | null = null;
  private readonly activeByKey = new Map<string, { peerId: string | number; canvas: RemoteDraftCanvasElement }>();
  private readonly externalMap: Map<string | number, HTMLCanvasElement>;
  private readonly idlePool: RemoteDraftCanvasElement[] = [];

  constructor(externalMap?: Map<string | number, HTMLCanvasElement>) {
    this.externalMap = externalMap ?? new Map<string | number, HTMLCanvasElement>();
  }

  public attachContainer = (el: HTMLDivElement | null): void => {
    if (this.container === el) return;
    if (this.container) {
      for (const entry of this.activeByKey.values()) {
        if (entry.canvas.parentNode === this.container) {
          this.container.removeChild(entry.canvas);
        }
      }
    }
    this.container = el;
    if (el) {
      for (const entry of this.activeByKey.values()) {
        if (entry.canvas.parentNode !== el) {
          el.appendChild(entry.canvas);
        }
      }
    }
  };

  public get(peerId: string | number): RemoteDraftCanvasElement | undefined {
    return this.activeByKey.get(String(peerId))?.canvas;
  }

  public getActiveCount(): number {
    return this.activeByKey.size;
  }

  public getTotalAllocatedPixels(): number {
    let total = 0;
    for (const entry of this.activeByKey.values()) {
      total += Math.max(0, entry.canvas.width) * Math.max(0, entry.canvas.height);
    }
    return total;
  }

  private applySurfaceSpec(
    canvas: RemoteDraftCanvasElement,
    spec: RemoteDraftSurfaceSpec,
    dimensions: CanvasDimensions,
    zoom: number
  ): void {
    if (canvas.width !== spec.surfaceW) {
      canvas.width = spec.surfaceW;
    }
    if (canvas.height !== spec.surfaceH) {
      canvas.height = spec.surfaceH;
    }

    canvas.__draftDocRect = spec.docRect;
    canvas.__draftScale = spec.draftScale;
    canvas.__draftDocBounds = {
      width: Math.max(1, Math.round(dimensions.width || 1)),
      height: Math.max(1, Math.round(dimensions.height || 1)),
    };

    const style = canvas.style;
    style.position = 'absolute';
    style.left = '0px';
    style.top = '0px';
    style.display = 'block';
    style.pointerEvents = 'none';
    style.width = `${spec.docRect.width}px`;
    style.height = `${spec.docRect.height}px`;
    style.transform = `translate3d(${spec.docRect.x}px, ${spec.docRect.y}px, 0)`;
    style.transformOrigin = '0 0';
    style.imageRendering = zoom > 1 && spec.draftScale >= 0.999 ? 'pixelated' : 'auto';
  }

  /**
   * Lazily allocates (or reuses) a bounded remote draft canvas for `peerId` and mounts it
   * inside the artboard overlay container.
   */
  public acquire(
    peerId: string | number,
    params: ComputeRemoteDraftSurfaceParams
  ): RemoteDraftCanvasElement | undefined {
    if (typeof document === 'undefined') return undefined;

    const key = String(peerId);
    const spec = computeRemoteDraftSurfaceSpec(params);
    const zoom = params.camera?.zoom ?? 1;

    let entry = this.activeByKey.get(key);
    let canvas: RemoteDraftCanvasElement;
    if (entry) {
      canvas = entry.canvas;
      // Clear previous peerId key if type changed (e.g., number vs string)
      if (entry.peerId !== peerId) {
        this.externalMap.delete(entry.peerId);
        entry.peerId = peerId;
      }
    } else {
      canvas =
        this.idlePool.pop() ?? (document.createElement('canvas') as RemoteDraftCanvasElement);
      canvas.setAttribute?.('data-peer-draft-id', key);
      canvas.className = 'block pointer-events-none';
      entry = { peerId, canvas };
      this.activeByKey.set(key, entry);
    }

    this.applySurfaceSpec(canvas, spec, params.dimensions, zoom);
    this.externalMap.set(peerId, canvas);

    if (this.container && canvas.parentNode !== this.container) {
      this.container.appendChild(canvas);
    }

    return canvas;
  }

  /**
   * Checks whether `peerId`'s active draft surface needs viewport recropping or rescaling
   * after a local camera pan/zoom/rotate/flip change.
   */
  public reconfigureIfNeeded(
    peerId: string | number,
    params: ComputeRemoteDraftSurfaceParams
  ): { canvas: RemoteDraftCanvasElement; reconfigured: boolean } | null {
    const entry = this.activeByKey.get(String(peerId));
    if (!entry) return null;

    const zoom = params.camera?.zoom ?? 1;
    const spec = computeRemoteDraftSurfaceSpec(params);
    const canvas = entry.canvas;

    if (!shouldReconfigureRemoteDraftSurface(canvas, spec)) {
      canvas.style.imageRendering =
        zoom > 1 && (canvas.__draftScale ?? 1) >= 0.999 ? 'pixelated' : 'auto';
      return { canvas, reconfigured: false };
    }

    const prevW = canvas.width;
    const prevH = canvas.height;
    this.applySurfaceSpec(canvas, spec, params.dimensions, zoom);
    // If backing pixel dimensions stayed identical while docRect/scale shifted, clear old translated pixels
    if (prevW === canvas.width && prevH === canvas.height && canvas.width > 0 && canvas.height > 0) {
      const ctx = canvas.getContext?.('2d');
      if (ctx) {
        ctx.save?.();
        ctx.resetTransform?.();
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.restore?.();
      }
    }
    return { canvas, reconfigured: true };
  }

  /**
   * Releases a peer's remote draft canvas immediately, shrinking its backing store to 0×0
   * to free VRAM/RAM and detaching it from the DOM.
   */
  public release(peerId: string | number): void {
    const key = String(peerId);
    const entry = this.activeByKey.get(key);
    if (!entry) {
      this.externalMap.delete(peerId);
      return;
    }

    this.activeByKey.delete(key);
    this.externalMap.delete(entry.peerId);
    this.externalMap.delete(peerId);

    const canvas = entry.canvas;
    if (canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }

    // Shrink backing store to 0×0 so Chromium/WebView2 releases GPU/RAM texture memory immediately
    canvas.width = 0;
    canvas.height = 0;
    canvas.__draftDocRect = undefined;
    canvas.__draftScale = undefined;
    canvas.__draftDocBounds = undefined;
    canvas.style.opacity = '';
    canvas.style.transform = '';
    canvas.style.width = '';
    canvas.style.height = '';

    if (this.idlePool.length < MAX_IDLE_RECYCLE_POOL) {
      this.idlePool.push(canvas);
    }
  }

  public releaseAll(): void {
    for (const key of Array.from(this.activeByKey.keys())) {
      this.release(key);
    }
    this.externalMap.clear();
    this.idlePool.length = 0;
  }
}
