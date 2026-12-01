/**
 * Optimized Time-lapse Capture Area Renderers
 *
 * Supports three capture areas with zero WebGL readPixels stalls:
 * 1. `artwork`     – Flat document composite using SparseTileGrid mipmap LOD tiles
 * 2. `canvas-view` – Frustum-culled adaptive-LOD viewport renderer replicating pan, zoom,
 *                    rotation, flipX/flipY, matte background, checkerboard, and value check
 * 3. `app-window`  – Native off-main-thread Windows GDI PrintWindow (PW_RENDERFULLCONTENT)
 *                    via Tauri Rust backend, gracefully falling back to `canvas-view` elsewhere.
 */

import {
  CanvasDimensions,
  LayerItem,
  isFolderLikeLayer,
  resolveToneDensityType,
} from '../types/editor';
import { getCanvasCompositeOperation } from './canvasUtils';
import { calculateVisibleDocumentBounds } from './compositor/bounds';
import { buildLayerTree, groupTreeNodesForCompositing } from './compositor/layerTree';
import { LayerTreeNode, ViewportTransform } from './compositor/types';
import { applyMultiFrameClip, renderFrameBorder } from './frameEngine';
import { SparseTileGrid, TILE_SIZE } from './tileEngine';
import { applyAdjustment } from './tonalEngine';
import { invokeTauri, isTauriRuntime, toArrayBuffer } from './timelapseStorage';

export interface TimelapseLiveCaptureContext {
  viewportElement?: HTMLElement | null;
  camera?: ViewportTransform | null;
  showCheckerboard?: boolean;
  valueCheckEnabled?: boolean;
  matteColor?: string;
  isDrawingActive?: () => boolean;
  documentName?: string;
}

// Reusable scratch buffers for zero per-capture allocation
let cvTileCanvas: HTMLCanvasElement | null = null;
let cvTileImgData: ImageData | null = null;
let cvScratchCanvas: HTMLCanvasElement | null = null;
let cvFolderPool: HTMLCanvasElement[] = [];

function acquireFolderScratch(depth: number, w: number, h: number): HTMLCanvasElement {
  let c = cvFolderPool[depth];
  if (!c) {
    c = document.createElement('canvas');
    cvFolderPool[depth] = c;
  }
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return c;
}

function resolveCanvasMatteColor(explicit?: string): string {
  if (explicit) return explicit;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    try {
      const val = getComputedStyle(document.documentElement)
        .getPropertyValue('--ui-canvas-matte')
        .trim();
      if (val) return val;
    } catch {
      // fallback below
    }
  }
  return '#161616';
}

/**
 * Computes optimal even output dimensions for `canvas-view` matching the current viewport aspect ratio.
 */
export function computeCanvasViewDimensions(
  viewportW: number,
  viewportH: number,
  maxCaptureDim: number
): { width: number; height: number } {
  const safeW = Math.max(64, viewportW);
  const safeH = Math.max(64, viewportH);
  const scale = Math.min(1, maxCaptureDim / Math.max(safeW, safeH));
  return {
    width: Math.max(2, Math.round((safeW * scale) / 2) * 2),
    height: Math.max(2, Math.round((safeH * scale) / 2) * 2),
  };
}

/**
 * Frustum-culled adaptive-LOD Canvas View renderer.
 * Only touches tiles intersecting the visible viewport frustum at the exact mipmap LOD needed for
 * `camera.zoom * outputScale`, avoiding GPU readback stalls completely.
 */
export function renderCanvasViewToCanvas(
  targetCanvas: HTMLCanvasElement,
  layers: LayerItem[],
  dimensions: CanvasDimensions,
  tileGrid: SparseTileGrid,
  viewportW: number,
  viewportH: number,
  camera: ViewportTransform,
  options?: {
    showCheckerboard?: boolean;
    valueCheckEnabled?: boolean;
    matteColor?: string;
  }
): boolean {
  if (typeof document === 'undefined') return false;
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return false;

  const outW = Math.max(2, Math.floor(targetCanvas.width));
  const outH = Math.max(2, Math.floor(targetCanvas.height));
  const safeVpW = Math.max(1, viewportW);
  const safeVpH = Math.max(1, viewportH);
  const docW = Math.max(1, dimensions.width);
  const docH = Math.max(1, dimensions.height);

  const scaleX = outW / safeVpW;
  const scaleY = outH / safeVpH;
  const effectiveZoom = Math.max(0.01, camera.zoom * Math.min(scaleX, scaleY));

  // Pick optimal mipmap LOD strictly from effective screen-pixel density
  const targetLod =
    effectiveZoom <= 0.14
      ? 3
      : effectiveZoom <= 0.28
        ? 2
        : effectiveZoom <= 0.55
          ? 1
          : 0;
  const lodDocSize = TILE_SIZE << targetLod;

  // Frustum-cull tiles to only what's currently visible on screen!
  const frustum = calculateVisibleDocumentBounds(safeVpW, safeVpH, camera, docW, docH);
  const minTx = Math.floor(frustum.minX / lodDocSize);
  const maxTx = Math.floor(frustum.maxX / lodDocSize);
  const minTy = Math.floor(frustum.minY / lodDocSize);
  const maxTy = Math.floor(frustum.maxY / lodDocSize);

  const matteColor = resolveCanvasMatteColor(options?.matteColor);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = options?.valueCheckEnabled ? 'grayscale(100%)' : 'none';
  ctx.fillStyle = matteColor;
  ctx.fillRect(0, 0, outW, outH);

  // Apply exact ViewportCompositor affine camera transform scaled to output buffer
  const applyCameraTransform = (c: CanvasRenderingContext2D) => {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.scale(scaleX, scaleY);
    c.translate(camera.pan.x, camera.pan.y);
    c.rotate((camera.rotation * Math.PI) / 180);
    c.scale((camera.flipX ? -1 : 1) * camera.zoom, (camera.flipY ? -1 : 1) * camera.zoom);
    c.translate(-docW / 2, -docH / 2);
  };

  applyCameraTransform(ctx);

  // Subtle artboard drop shadow & crisp paper/checkerboard backdrop
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 18 / Math.max(0.1, camera.zoom);
  ctx.shadowOffsetY = 4 / Math.max(0.1, camera.zoom);
  ctx.fillStyle = options?.showCheckerboard ? '#222222' : '#ffffff';
  ctx.fillRect(0, 0, docW, docH);
  ctx.restore();

  // Clip artwork strictly to document bounds
  ctx.beginPath();
  ctx.rect(0, 0, docW, docH);
  ctx.clip();

  if (options?.showCheckerboard) {
    const cell = Math.max(8, Math.round(16 / Math.max(0.1, effectiveZoom)));
    ctx.fillStyle = '#2c2c2c';
    const sx = Math.max(0, Math.floor(frustum.minX / cell) * cell);
    const sy = Math.max(0, Math.floor(frustum.minY / cell) * cell);
    const ex = Math.min(docW, frustum.maxX);
    const ey = Math.min(docH, frustum.maxY);
    for (let y = sy; y < ey; y += cell) {
      const rowOffset = (Math.floor(y / cell) & 1) * cell;
      for (let x = sx + rowOffset; x < ex; x += cell * 2) {
        ctx.fillRect(x, y, cell, cell);
      }
    }
  }

  if (!cvTileCanvas) {
    cvTileCanvas = document.createElement('canvas');
    cvTileCanvas.width = TILE_SIZE;
    cvTileCanvas.height = TILE_SIZE;
  }
  const tileCanvas = cvTileCanvas;
  const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true });
  if (!tileCtx) {
    ctx.restore();
    return false;
  }
  if (!cvTileImgData) {
    cvTileImgData = tileCtx.createImageData(TILE_SIZE, TILE_SIZE);
  }
  const reusableImgData = cvTileImgData;

  const drawSingleLayer = (
    dstCtx: CanvasRenderingContext2D,
    layer: LayerItem,
    opacityMul: number,
    compositeOverride?: GlobalCompositeOperation
  ) => {
    const toneDensityMul =
      layer.toneEnabled && resolveToneDensityType(layer) === 'specified'
        ? Math.max(0, Math.min(1, (layer.toneDensity ?? 40) / 100))
        : 1.0;
    const alpha = Math.max(0, Math.min(1, layer.opacity * opacityMul * toneDensityMul));
    if (alpha <= 0.001) return;

    const allTiles = tileGrid.getOrBuildLodTiles(layer.id, targetLod);
    if (allTiles.length === 0) return;

    dstCtx.save();
    dstCtx.globalAlpha = alpha;
    dstCtx.globalCompositeOperation =
      compositeOverride ?? getCanvasCompositeOperation(layer.blendMode);
    dstCtx.imageSmoothingEnabled = effectiveZoom < 2.0;

    for (const tile of allTiles) {
      // Frustum culling!
      if (
        tile.tileX < minTx ||
        tile.tileX > maxTx ||
        tile.tileY < minTy ||
        tile.tileY > maxTy
      ) {
        continue;
      }
      const rgba = tileGrid.getTileAsRGBA(tile);
      reusableImgData.data.set(rgba);
      tileCtx.putImageData(reusableImgData, 0, 0);
      dstCtx.drawImage(
        tileCanvas,
        tile.tileX * lodDocSize,
        tile.tileY * lodDocSize,
        lodDocSize,
        lodDocSize
      );
    }
    dstCtx.restore();
  };

  const renderNodes = (
    dstCtx: CanvasRenderingContext2D,
    nodes: LayerTreeNode[],
    opacityMul: number,
    depth = 0
  ) => {
    const renderOrder = nodes.slice().reverse();
    const groups = groupTreeNodesForCompositing(renderOrder);

    for (const group of groups) {
      const baseNode = group.baseNode;
      const baseLayer = baseNode.layer;
      if (!baseLayer.visible || baseLayer.opacity <= 0.001) continue;

      if (baseLayer.type === 'frame-folder') {
        const folderOpacity = opacityMul * baseLayer.opacity;
        const frames = (baseLayer.comicFrames || []).filter((f) => f.polygon.length >= 3);
        const shouldClip = frames.length > 0 && frames.some((f) => f.clipChildren !== false);
        const tmp = acquireFolderScratch(depth, outW, outH);
        const tmpCtx = tmp.getContext('2d');
        if (tmpCtx) {
          tmpCtx.setTransform(1, 0, 0, 1, 0, 0);
          tmpCtx.clearRect(0, 0, outW, outH);
          applyCameraTransform(tmpCtx);
          tmpCtx.save();
          if (shouldClip) applyMultiFrameClip(tmpCtx, frames);
          for (const f of frames) {
            if (f.fillBackground !== false) {
              tmpCtx.fillStyle = f.fillColor || '#ffffff';
              tmpCtx.beginPath();
              tmpCtx.moveTo(f.polygon[0].x, f.polygon[0].y);
              for (let i = 1; i < f.polygon.length; i++) {
                tmpCtx.lineTo(f.polygon[i].x, f.polygon[i].y);
              }
              tmpCtx.closePath();
              tmpCtx.fill();
            }
          }
          if (baseNode.children.length > 0) {
            renderNodes(tmpCtx, baseNode.children, 1.0, depth + 1);
          }
          tmpCtx.restore();
          for (const f of frames) {
            renderFrameBorder(tmpCtx, f, false);
          }
          dstCtx.save();
          dstCtx.setTransform(1, 0, 0, 1, 0, 0);
          dstCtx.globalAlpha = Math.max(0, Math.min(1, folderOpacity));
          const blend = baseLayer.blendMode === 'pass-through' ? 'normal' : baseLayer.blendMode;
          dstCtx.globalCompositeOperation = getCanvasCompositeOperation(blend);
          dstCtx.drawImage(tmp, 0, 0);
          dstCtx.restore();
        }
        continue;
      }

      if (baseLayer.type === 'folder') {
        const folderOpacity = opacityMul * baseLayer.opacity;
        if (baseLayer.blendMode === 'pass-through') {
          if (baseNode.children.length > 0) {
            renderNodes(dstCtx, baseNode.children, folderOpacity, depth);
          }
        } else {
          const tmp = acquireFolderScratch(depth, outW, outH);
          const tmpCtx = tmp.getContext('2d');
          if (tmpCtx) {
            tmpCtx.setTransform(1, 0, 0, 1, 0, 0);
            tmpCtx.clearRect(0, 0, outW, outH);
            applyCameraTransform(tmpCtx);
            if (baseNode.children.length > 0) {
              renderNodes(tmpCtx, baseNode.children, 1.0, depth + 1);
            }
            dstCtx.save();
            dstCtx.setTransform(1, 0, 0, 1, 0, 0);
            dstCtx.globalAlpha = Math.max(0, Math.min(1, folderOpacity));
            dstCtx.globalCompositeOperation = getCanvasCompositeOperation(baseLayer.blendMode);
            dstCtx.drawImage(tmp, 0, 0);
            dstCtx.restore();
          }
        }
        continue;
      }

      if (baseLayer.type === 'adjustment' && baseLayer.adjustmentData) {
        try {
          const imgData = dstCtx.getImageData(0, 0, outW, outH);
          applyAdjustment(imgData, baseLayer.adjustmentData, undefined, baseLayer.opacity * opacityMul);
          dstCtx.putImageData(imgData, 0, 0);
        } catch {
          // ignore mock context
        }
        continue;
      }

      const activeClipped = group.clippedNodes.filter(
        (cn) => cn.layer.visible && cn.layer.opacity > 0.001 && !isFolderLikeLayer(cn.layer)
      );

      if (activeClipped.length === 0) {
        drawSingleLayer(dstCtx, baseLayer, opacityMul);
      } else {
        if (!cvScratchCanvas) cvScratchCanvas = document.createElement('canvas');
        if (cvScratchCanvas.width !== outW) cvScratchCanvas.width = outW;
        if (cvScratchCanvas.height !== outH) cvScratchCanvas.height = outH;
        const grpCtx = cvScratchCanvas.getContext('2d');
        if (!grpCtx) {
          drawSingleLayer(dstCtx, baseLayer, opacityMul);
          continue;
        }
        grpCtx.setTransform(1, 0, 0, 1, 0, 0);
        grpCtx.clearRect(0, 0, outW, outH);
        applyCameraTransform(grpCtx);
        drawSingleLayer(grpCtx, baseLayer, 1.0, 'source-over');
        for (const cn of activeClipped) {
          drawSingleLayer(grpCtx, cn.layer, 1.0, 'source-atop');
        }
        dstCtx.save();
        dstCtx.setTransform(1, 0, 0, 1, 0, 0);
        dstCtx.globalAlpha = Math.max(0, Math.min(1, opacityMul));
        dstCtx.globalCompositeOperation = getCanvasCompositeOperation(baseLayer.blendMode);
        dstCtx.drawImage(cvScratchCanvas, 0, 0);
        dstCtx.restore();
      }
    }
  };

  const tree = buildLayerTree(layers);
  renderNodes(ctx, tree, 1.0);
  ctx.restore();
  return true;
}

/**
 * Captures the live native desktop InkStudio app window (UI + panels + live WebGL canvas)
 * off the main JS thread using Rust's Win32 `PrintWindow(PW_CLIENTONLY | PW_RENDERFULLCONTENT)`.
 * Returns `{ width, height }` if captured, or `null` when unavailable (caller falls back smoothly).
 */
export async function captureNativeAppWindowToCanvas(
  targetCanvas: HTMLCanvasElement,
  maxCaptureDim: number
): Promise<{ width: number; height: number } | null> {
  if (!isTauriRuntime() || typeof document === 'undefined') return null;
  try {
    const raw = await invokeTauri<ArrayBuffer | Uint8Array | number[]>(
      'timelapse_capture_app_window',
      { maxDim: Math.max(320, Math.min(3840, Math.round(maxCaptureDim))) }
    );
    const buf = toArrayBuffer(raw);
    if (buf.byteLength < 12) return null;

    const view = new DataView(buf);
    const width = view.getUint32(0, true);
    const height = view.getUint32(4, true);
    if (width < 2 || height < 2 || width > 4096 || height > 4096) return null;

    const expectedBytes = width * height * 4;
    if (buf.byteLength < 8 + expectedBytes) return null;

    targetCanvas.width = width;
    targetCanvas.height = height;
    const ctx = targetCanvas.getContext('2d');
    if (!ctx) return null;

    const rgba = new Uint8ClampedArray(buf, 8, expectedBytes);
    const imgData =
      typeof ImageData !== 'undefined'
        ? new ImageData(rgba, width, height)
        : (() => {
            const d = ctx.createImageData(width, height);
            d.data.set(rgba);
            return d;
          })();
    ctx.putImageData(imgData, 0, 0);
    return { width, height };
  } catch {
    return null;
  }
}
