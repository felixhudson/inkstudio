import { BlendMode, CanvasDimensions, ComicFrame, isFolderLikeLayer } from '../../types/editor';
import { buildFrameBorderTriangles, triangulatePolygon } from '../frameEngine';
import { SparseTileGrid } from '../tileEngine';
import { parseHexColor } from './bounds';
import {
  blitFolderTexture,
  drawFramePolygonTriangles,
  renderAdjustmentLayer,
} from './effectsPass';
import {
  copyFboSurface,
  createFboSurface,
  ensureFboSurfaceSize,
  ensureFolderPingPong,
} from './fboManager';
import { renderLayerWithStyles, renderSingleLayer } from './layerRenderer';
import { flattenLayerTreeToUnits, partitionUnitsForActiveLayer } from './layerTree';
import { serializeUnitSignature } from './stackCache';
import { hasActiveLayerStyles } from './shaders/effectShaders';
import { getMaskTexture } from './tileTexturePool';
import {
  CompositingUnit,
  CompositorState,
  DocumentBounds,
  LayerTreeNode,
  PingPongTarget,
  ViewportTransform,
} from './types';

// WeakMap geometry caches eliminate O(n^2) ear-clipping & border triangulation on every frame
const frameFillTriCache = new WeakMap<Array<{ x: number; y: number }>, Float32Array>();
const frameBorderTriCache = new WeakMap<Array<{ x: number; y: number }>, Map<number, Float32Array>>();
const framesBoundsCache = new WeakMap<ComicFrame[], DocumentBounds>();

function getCachedFrameFillVerts(polygon: Array<{ x: number; y: number }>): Float32Array {
  let verts = frameFillTriCache.get(polygon);
  if (!verts) {
    verts = triangulatePolygon(polygon);
    frameFillTriCache.set(polygon, verts);
  }
  return verts;
}

function getCachedFrameBorderVerts(
  polygon: Array<{ x: number; y: number }>,
  borderWidth: number
): Float32Array {
  let byWidth = frameBorderTriCache.get(polygon);
  if (!byWidth) {
    byWidth = new Map();
    frameBorderTriCache.set(polygon, byWidth);
  }
  let verts = byWidth.get(borderWidth);
  if (!verts) {
    verts = buildFrameBorderTriangles(polygon, borderWidth);
    byWidth.set(borderWidth, verts);
  }
  return verts;
}

function getCachedFramesUnionBounds(frames: ComicFrame[]): DocumentBounds | null {
  let cached = framesBoundsCache.get(frames);
  if (cached) return cached;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxBorder = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!f.polygon || f.polygon.length < 3) continue;
    const bw = f.borderWidth || 3;
    if (bw > maxBorder) maxBorder = bw;
    for (let j = 0; j < f.polygon.length; j++) {
      const pt = f.polygon[j];
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;
  const pad = Math.ceil(maxBorder) + 4;
  cached = {
    minX: Math.floor(minX - pad),
    minY: Math.floor(minY - pad),
    maxX: Math.ceil(maxX + pad),
    maxY: Math.ceil(maxY + pad),
  };
  framesBoundsCache.set(frames, cached);
  return cached;
}

/**
 * Renders child nodes of an isolated folder or manga frame-folder into `folderTarget`,
 * applying intra-folder below/active/above stack caching when the user is actively drawing
 * on a child layer inside the folder (eliminating re-rendering of sibling layers every frame!).
 */
function renderFolderChildrenWithCache(
  state: CompositorState,
  gl: WebGL2RenderingContext,
  folderLayerId: string,
  children: LayerTreeNode[],
  dimensions: CanvasDimensions,
  grid: SparseTileGrid,
  frustum: DocumentBounds,
  viewportW: number,
  viewportH: number,
  transform: ViewportTransform,
  dpr: number,
  folderTarget: PingPongTarget,
  depth: number,
  canUseFolderCache: boolean
): void {
  const opts = state.currentOptions;
  const activeLayerId = opts?.activeLayerId ?? opts?.activeDraftLayerId ?? null;
  const allowCache =
    canUseFolderCache &&
    !state.isCameraMoving &&
    depth === 0 &&
    Boolean(activeLayerId) &&
    activeLayerId !== folderLayerId &&
    !opts?.bypassStackCache &&
    children.length > 1;

  if (!allowCache) {
    folderTarget.activeIndex = 0;
    const childSurf = folderTarget.surfaces[0];
    gl.bindFramebuffer(gl.FRAMEBUFFER, childSurf.fbo);
    gl.viewport(0, 0, viewportW, viewportH);
    gl.disable(gl.STENCIL_TEST);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    if (children.length > 0) {
      renderNodeList(
        state,
        gl,
        children,
        dimensions,
        grid,
        frustum,
        viewportW,
        viewportH,
        transform,
        dpr,
        folderTarget,
        depth + 1,
        1.0
      );
    }
    return;
  }

  const childUnits = flattenLayerTreeToUnits(children, 1.0);
  const childPartition = partitionUnitsForActiveLayer(childUnits, activeLayerId);
  const hasCacheableSiblings =
    childPartition.activeUnit !== null &&
    (childPartition.belowUnits.length > 0 || childPartition.aboveCachedUnits.length > 0);

  if (!hasCacheableSiblings) {
    folderTarget.activeIndex = 0;
    const childSurf = folderTarget.surfaces[0];
    gl.bindFramebuffer(gl.FRAMEBUFFER, childSurf.fbo);
    gl.viewport(0, 0, viewportW, viewportH);
    gl.disable(gl.STENCIL_TEST);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    for (const u of childUnits) {
      renderCompositingUnit(
        state,
        gl,
        u,
        dimensions,
        grid,
        frustum,
        viewportW,
        viewportH,
        transform,
        dpr,
        folderTarget,
        depth + 1,
        false
      );
    }
    return;
  }

  if (childPartition.belowUnits.length > 0 && !state.folderBelowCacheFbo) {
    state.folderBelowCacheFbo = createFboSurface(gl, false);
  }
  if (childPartition.aboveCachedUnits.length > 0 && !state.folderAboveCacheFbo) {
    state.folderAboveCacheFbo = createFboSurface(gl, false);
  }

  const belowReady =
    childPartition.belowUnits.length === 0 ||
    Boolean(
      state.folderBelowCacheFbo &&
        ensureFboSurfaceSize(gl, state.folderBelowCacheFbo, viewportW, viewportH)
    );
  const aboveReady =
    childPartition.aboveCachedUnits.length === 0 ||
    Boolean(
      state.folderAboveCacheFbo &&
        ensureFboSurfaceSize(gl, state.folderAboveCacheFbo, viewportW, viewportH)
    );

  if (!belowReady || !aboveReady) {
    folderTarget.activeIndex = 0;
    const childSurf = folderTarget.surfaces[0];
    gl.bindFramebuffer(gl.FRAMEBUFFER, childSurf.fbo);
    gl.viewport(0, 0, viewportW, viewportH);
    gl.disable(gl.STENCIL_TEST);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    for (const u of childUnits) {
      renderCompositingUnit(
        state,
        gl,
        u,
        dimensions,
        grid,
        frustum,
        viewportW,
        viewportH,
        transform,
        dpr,
        folderTarget,
        depth + 1,
        false
      );
    }
    return;
  }

  const getLayerVer = (id: string) =>
    typeof grid.getLayerVersion === 'function' ? grid.getLayerVersion(id) : 0;
  const getMaskEpoch = (id: string) => state.maskInvalidationEpochs.get(id) ?? 0;
  const gridId = typeof grid.getGridId === 'function' ? grid.getGridId() : 0;
  const gridEpoch = typeof grid.getGridEpoch === 'function' ? grid.getGridEpoch() : 0;
  const commonSig =
    `fld:${folderLayerId}|${viewportW}x${viewportH}@${dpr}|${dimensions.width}x${dimensions.height}@${dimensions.dpi ?? 600}|` +
    `${transform.pan.x},${transform.pan.y},${transform.zoom},${transform.rotation},${transform.flipX ? 1 : 0},${transform.flipY ? 1 : 0}|` +
    `g:${gridId}:${gridEpoch}|cm:${opts?.colorMode ?? 'color'}`;

  let folderBelowSig = '';
  let folderBelowDirty = false;
  if (childPartition.belowUnits.length > 0) {
    const sigs = childPartition.belowUnits.map((u) =>
      serializeUnitSignature(u, getLayerVer, getMaskEpoch)
    );
    folderBelowSig = `${commonSig}|below:[${sigs.join('||')}]`;
    folderBelowDirty = folderBelowSig !== state.folderCacheBelowSig;
  }

  let folderAboveSig = '';
  let folderAboveDirty = false;
  if (childPartition.aboveCachedUnits.length > 0) {
    const sigs = childPartition.aboveCachedUnits.map((u) =>
      serializeUnitSignature(u, getLayerVer, getMaskEpoch)
    );
    folderAboveSig = `${commonSig}|strat:${childPartition.aboveStrategy}:${childPartition.aboveCacheBlendMode}|above:[${sigs.join('||')}]`;
    folderAboveDirty = folderAboveSig !== state.folderCacheAboveSig;
  }

  // 1. Rebuild folderAboveCacheFbo only when upper siblings changed
  if (folderAboveDirty && state.folderAboveCacheFbo) {
    folderTarget.activeIndex = 0;
    const surf = folderTarget.surfaces[0];
    gl.bindFramebuffer(gl.FRAMEBUFFER, surf.fbo);
    gl.viewport(0, 0, viewportW, viewportH);
    gl.disable(gl.STENCIL_TEST);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    const overrideRootBlend = childPartition.aboveStrategy === 'baked-single-blend';
    for (const u of childPartition.aboveCachedUnits) {
      renderCompositingUnit(
        state,
        gl,
        u,
        dimensions,
        grid,
        frustum,
        viewportW,
        viewportH,
        transform,
        dpr,
        folderTarget,
        depth + 1,
        overrideRootBlend
      );
    }
    copyFboSurface(
      state,
      gl,
      folderTarget.surfaces[folderTarget.activeIndex],
      state.folderAboveCacheFbo,
      viewportW,
      viewportH,
      false
    );
    state.folderCacheAboveSig = folderAboveSig;
    state.folderCacheStats.aboveRebuilds++;
  }

  // 2. Populate folderTarget with below siblings (cached blit or rebuild)
  if (childPartition.belowUnits.length === 0) {
    folderTarget.activeIndex = 0;
    const surf = folderTarget.surfaces[0];
    gl.bindFramebuffer(gl.FRAMEBUFFER, surf.fbo);
    gl.viewport(0, 0, viewportW, viewportH);
    gl.disable(gl.STENCIL_TEST);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    if (!folderAboveDirty && childPartition.aboveCachedUnits.length > 0) {
      state.folderCacheStats.cacheHits++;
    }
  } else if (folderBelowDirty && state.folderBelowCacheFbo) {
    folderTarget.activeIndex = 0;
    const surf = folderTarget.surfaces[0];
    gl.bindFramebuffer(gl.FRAMEBUFFER, surf.fbo);
    gl.viewport(0, 0, viewportW, viewportH);
    gl.disable(gl.STENCIL_TEST);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    for (const u of childPartition.belowUnits) {
      renderCompositingUnit(
        state,
        gl,
        u,
        dimensions,
        grid,
        frustum,
        viewportW,
        viewportH,
        transform,
        dpr,
        folderTarget,
        depth + 1,
        false
      );
    }
    copyFboSurface(
      state,
      gl,
      folderTarget.surfaces[folderTarget.activeIndex],
      state.folderBelowCacheFbo,
      viewportW,
      viewportH,
      false
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, folderTarget.surfaces[folderTarget.activeIndex].fbo);
    gl.viewport(0, 0, viewportW, viewportH);
    state.folderCacheBelowSig = folderBelowSig;
    state.folderCacheStats.belowRebuilds++;
  } else if (state.folderBelowCacheFbo) {
    folderTarget.activeIndex = 0;
    copyFboSurface(
      state,
      gl,
      state.folderBelowCacheFbo,
      folderTarget.surfaces[0],
      viewportW,
      viewportH,
      false
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, folderTarget.surfaces[0].fbo);
    gl.viewport(0, 0, viewportW, viewportH);
    if (!folderAboveDirty) {
      state.folderCacheStats.cacheHits++;
    }
  }

  // 3. Render active child unit (+ live activeDraftCanvas in-stack!)
  if (childPartition.activeUnit) {
    renderCompositingUnit(
      state,
      gl,
      childPartition.activeUnit,
      dimensions,
      grid,
      frustum,
      viewportW,
      viewportH,
      transform,
      dpr,
      folderTarget,
      depth + 1,
      false
    );
  }

  // 4. Render any dynamic non-associative upper siblings
  for (const u of childPartition.aboveDynamicUnits) {
    renderCompositingUnit(
      state,
      gl,
      u,
      dimensions,
      grid,
      frustum,
      viewportW,
      viewportH,
      transform,
      dpr,
      folderTarget,
      depth + 1,
      false
    );
  }

  // 5. Composite baked folderAboveCacheFbo in 1 blit pass
  if (childPartition.aboveCachedUnits.length > 0 && state.folderAboveCacheFbo) {
    const aboveBlend: BlendMode =
      childPartition.aboveStrategy === 'baked-single-blend'
        ? childPartition.aboveCacheBlendMode
        : 'normal';
    blitFolderTexture(
      state,
      gl,
      state.folderAboveCacheFbo.texture,
      aboveBlend,
      1.0,
      viewportW,
      viewportH,
      folderTarget,
      false
    );
  }
}

/**
 * Renders a single atomic CompositingUnit (an isolated folder, adjustment layer, or base + clipped group)
 * into the active Ping-Pong target.
 */
export function renderCompositingUnit(
  state: CompositorState,
  gl: WebGL2RenderingContext,
  unit: CompositingUnit,
  dimensions: CanvasDimensions,
  grid: SparseTileGrid,
  frustum: DocumentBounds,
  viewportW: number,
  viewportH: number,
  transform: ViewportTransform,
  dpr: number,
  target: PingPongTarget | null,
  depth: number,
  overrideRootBlendNormal: boolean
): void {
  const group = unit.group;
  const baseNode = group.baseNode;
  const baseLayer = overrideRootBlendNormal
    ? { ...baseNode.layer, blendMode: 'normal' as BlendMode }
    : baseNode.layer;

  if (!baseLayer.visible || baseLayer.opacity <= 0.001) {
    return;
  }

  if (baseLayer.type === 'frame-folder') {
    const rawFrames = baseLayer.comicFrames || [];
    const frames = rawFrames.filter((f) => f.polygon.length >= 3);
    const shouldClip = frames.length > 0 && frames.some((f) => f.clipChildren !== false);

    // Frustum cull completely off-screen manga frame folders and intersect child frustum to panel bounds!
    let childFrustum = frustum;
    if (shouldClip && frames.length > 0) {
      const framesBounds = getCachedFramesUnionBounds(rawFrames);
      if (framesBounds) {
        if (
          framesBounds.maxX <= frustum.minX ||
          framesBounds.minX >= frustum.maxX ||
          framesBounds.maxY <= frustum.minY ||
          framesBounds.minY >= frustum.maxY
        ) {
          return;
        }
        childFrustum = {
          minX: Math.max(frustum.minX, framesBounds.minX),
          minY: Math.max(frustum.minY, framesBounds.minY),
          maxX: Math.min(frustum.maxX, framesBounds.maxX),
          maxY: Math.min(frustum.maxY, framesBounds.maxY),
        };
      }
    }

    const folderTarget = ensureFolderPingPong(state, gl, depth, viewportW, viewportH);
    if (!folderTarget) return;

    // 1. Render nested child layers into folderTarget (with intra-folder sibling stack caching!)
    const activeLayerId = state.currentOptions?.activeLayerId ?? state.currentOptions?.activeDraftLayerId ?? null;
    const isActiveFolder = Boolean(activeLayerId && unit.containedLayerIds.has(activeLayerId));
    renderFolderChildrenWithCache(
      state,
      gl,
      baseLayer.id,
      baseNode.children,
      dimensions,
      grid,
      childFrustum,
      viewportW,
      viewportH,
      transform,
      dpr,
      folderTarget,
      depth,
      isActiveFolder
    );

    const renderedChildrenTex = folderTarget.surfaces[folderTarget.activeIndex].texture;
    const outIdx: 0 | 1 = folderTarget.activeIndex === 0 ? 1 : 0;
    const outSurf = folderTarget.surfaces[outIdx];

    gl.bindFramebuffer(gl.FRAMEBUFFER, outSurf.fbo);
    gl.viewport(0, 0, viewportW, viewportH);
    gl.disable(gl.STENCIL_TEST);
    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

    if (frames.length > 0 && state.framePolyProgram && state.framePolyBuffer) {
      // 2. Write frame polygon interiors into stencil buffer (and optional background fill)
      if (shouldClip) {
        gl.enable(gl.STENCIL_TEST);
        gl.stencilMask(0xFF);
        gl.stencilFunc(gl.ALWAYS, 1, 0xFF);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      }

      for (const frame of frames) {
        const fillVerts = getCachedFrameFillVerts(frame.polygon);
        if (fillVerts.length < 6) continue;
        const doFill = frame.fillBackground !== false;
        if (!doFill) {
          gl.colorMask(false, false, false, false);
        }
        const [fr, fg, fb] = parseHexColor(frame.fillColor || '#ffffff');
        drawFramePolygonTriangles(
          state,
          gl,
          fillVerts,
          fr,
          fg,
          fb,
          1.0,
          dimensions,
          viewportW,
          viewportH,
          transform,
          dpr
        );
        if (!doFill) {
          gl.colorMask(true, true, true, true);
        }
      }

      // 3. Blit rendered children strictly inside stencil == 1
      if (shouldClip) {
        gl.stencilMask(0x00);
        gl.stencilFunc(gl.EQUAL, 1, 0xFF);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      }

      blitFolderTexture(
        state,
        gl,
        renderedChildrenTex,
        'normal',
        1.0,
        viewportW,
        viewportH,
        null,
        shouldClip
      );

      gl.stencilMask(0xFF);
      gl.disable(gl.STENCIL_TEST);

      // 4. Draw crisp frame borders ON TOP of clipped folder contents (cached geometry)
      for (const frame of frames) {
        const borderVerts = getCachedFrameBorderVerts(frame.polygon, frame.borderWidth || 3);
        if (borderVerts.length < 6) continue;
        const [sr, sg, sb] = parseHexColor(frame.strokeColor || '#000000');
        drawFramePolygonTriangles(
          state,
          gl,
          borderVerts,
          sr,
          sg,
          sb,
          1.0,
          dimensions,
          viewportW,
          viewportH,
          transform,
          dpr
        );
      }

      folderTarget.activeIndex = outIdx;
    }

    // 5. Composite finished frame folder onto parent framebuffer
    const parentFbo = target ? target.surfaces[target.activeIndex].fbo : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, parentFbo);
    gl.viewport(0, 0, viewportW, viewportH);

    const folderMaskTex =
      baseLayer.maskCanvas && baseLayer.maskEnabled !== false
        ? getMaskTexture(state, baseLayer)
        : null;
    const folderBlend = baseLayer.blendMode === 'pass-through' ? 'normal' : baseLayer.blendMode;
    blitFolderTexture(
      state,
      gl,
      folderTarget.surfaces[folderTarget.activeIndex].texture,
      folderBlend,
      baseLayer.opacity * unit.inheritedOpacity,
      viewportW,
      viewportH,
      target,
      false,
      folderMaskTex
    );
    return;
  }

  if (baseLayer.type === 'folder') {
    const folderTarget = ensureFolderPingPong(state, gl, depth, viewportW, viewportH);
    if (!folderTarget) return;

    const activeLayerId = state.currentOptions?.activeLayerId ?? state.currentOptions?.activeDraftLayerId ?? null;
    const isActiveFolder = Boolean(activeLayerId && unit.containedLayerIds.has(activeLayerId));
    renderFolderChildrenWithCache(
      state,
      gl,
      baseLayer.id,
      baseNode.children,
      dimensions,
      grid,
      frustum,
      viewportW,
      viewportH,
      transform,
      dpr,
      folderTarget,
      depth,
      isActiveFolder
    );

    // Restore parent target framebuffer and blit isolated folder result
    const parentFbo = target ? target.surfaces[target.activeIndex].fbo : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, parentFbo);
    gl.viewport(0, 0, viewportW, viewportH);

    const folderMaskTex =
      baseLayer.maskCanvas && baseLayer.maskEnabled !== false
        ? getMaskTexture(state, baseLayer)
        : null;
    const folderBlend = baseLayer.blendMode === 'pass-through' ? 'normal' : baseLayer.blendMode;
    blitFolderTexture(
      state,
      gl,
      folderTarget.surfaces[folderTarget.activeIndex].texture,
      folderBlend,
      baseLayer.opacity * unit.inheritedOpacity,
      viewportW,
      viewportH,
      target,
      false,
      folderMaskTex
    );
    return;
  }

  const activeClippedLayers = group.clippedNodes
    .map((n) => n.layer)
    .filter((cl) => cl.visible && cl.opacity > 0.001 && !isFolderLikeLayer(cl));

  const baseEffectiveOpacity = unit.inheritedOpacity;

  if (baseLayer.type === 'adjustment' && baseLayer.adjustmentData) {
    renderAdjustmentLayer(
      state,
      gl,
      baseLayer,
      transform,
      dimensions,
      viewportW,
      viewportH,
      dpr,
      baseEffectiveOpacity,
      target,
      false
    );
    return;
  }

  const baseHasStyles = hasActiveLayerStyles(baseLayer.styles);

  if (activeClippedLayers.length > 0) {
    // Record base layer silhouette in stencil buffer of the current Ping-Pong surface
    gl.enable(gl.STENCIL_TEST);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.stencilMask(0xFF);
    gl.stencilFunc(gl.ALWAYS, 1, 0xFF);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);

    if (baseHasStyles) {
      // Record base layer silhouette in stencil without writing colors
      gl.colorMask(false, false, false, false);
      renderSingleLayer(
        state,
        gl,
        { ...baseLayer, blendMode: 'normal' },
        dimensions,
        grid,
        frustum,
        baseEffectiveOpacity,
        target,
        true
      );
      gl.colorMask(true, true, true, true);

      // Draw base layer with styles (do not overwrite stencil with shadow/glow)
      gl.stencilMask(0x00);
      renderLayerWithStyles(
        state,
        gl,
        baseLayer,
        dimensions,
        grid,
        frustum,
        viewportW,
        viewportH,
        transform,
        dpr,
        baseEffectiveOpacity,
        target,
        true
      );
      gl.stencilMask(0xFF);
    } else {
      renderSingleLayer(
        state,
        gl,
        baseLayer,
        dimensions,
        grid,
        frustum,
        baseEffectiveOpacity,
        target,
        true
      );
    }

    // Render clipped layers: only draw over opaque pixels of base layer (stencil == 1)
    gl.stencilMask(0x00);
    gl.stencilFunc(gl.EQUAL, 1, 0xFF);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);

    for (const clippedLayer of activeClippedLayers) {
      if (hasActiveLayerStyles(clippedLayer.styles)) {
        renderLayerWithStyles(
          state,
          gl,
          clippedLayer,
          dimensions,
          grid,
          frustum,
          viewportW,
          viewportH,
          transform,
          dpr,
          baseEffectiveOpacity,
          target,
          true
        );
      } else {
        renderSingleLayer(
          state,
          gl,
          clippedLayer,
          dimensions,
          grid,
          frustum,
          baseEffectiveOpacity,
          target,
          true
        );
      }
    }

    gl.stencilMask(0xFF);
    gl.disable(gl.STENCIL_TEST);
  } else {
    gl.disable(gl.STENCIL_TEST);
    if (baseHasStyles) {
      renderLayerWithStyles(
        state,
        gl,
        baseLayer,
        dimensions,
        grid,
        frustum,
        viewportW,
        viewportH,
        transform,
        dpr,
        baseEffectiveOpacity,
        target,
        false
      );
    } else {
      renderSingleLayer(
        state,
        gl,
        baseLayer,
        dimensions,
        grid,
        frustum,
        baseEffectiveOpacity,
        target,
        false
      );
    }
  }
}

/**
 * Recursively composite a layer hierarchy, supporting folder pass-through and isolated offscreen rendering.
 */
export function renderNodeList(
  state: CompositorState,
  gl: WebGL2RenderingContext,
  nodes: LayerTreeNode[],
  dimensions: CanvasDimensions,
  grid: SparseTileGrid,
  frustum: DocumentBounds,
  viewportW: number,
  viewportH: number,
  transform: ViewportTransform,
  dpr: number,
  target: PingPongTarget | null,
  depth: number,
  inheritedOpacity: number
): void {
  const units = flattenLayerTreeToUnits(nodes, inheritedOpacity);
  for (const unit of units) {
    renderCompositingUnit(
      state,
      gl,
      unit,
      dimensions,
      grid,
      frustum,
      viewportW,
      viewportH,
      transform,
      dpr,
      target,
      depth,
      false
    );
  }
}
