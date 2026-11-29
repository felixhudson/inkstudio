import { BrushSettings, isPaintTool } from '../../../types/editor';
import { getGpu2DContext } from '../../../utils/canvasUtils';
import {
  buildSecondaryBrushSettings,
  renderCompleteStroke,
  resolveDualBrushConfig,
} from '../../../engine/BrushEngine';
import { useUiStore } from '../../../stores';
import {
  QUICK_SHAPE_HOLD_MS,
  QUICK_SHAPE_HOLD_TOLERANCE_SCREEN_PX,
  QUICK_SHAPE_MIN_STROKE_LENGTH_DOC,
  QuickShapeGeometry,
  buildQuickShapePreview,
  computeQuickShapeBounds,
  createQuickShapeSession,
  extractQuickShapeStrokeStyle,
  playQuickShapeSnapClick,
  recognizeQuickShape,
  sampleQuickShapePoints,
  updateQuickShapeFromDrag,
} from '../../../utils/quickShapeEngine';
import { DraftCanvasElement, applySelectionCanvasClip } from '../types';
import { resetAndClearOffscreenDraftCanvas } from './strokeHelpers';
import {
  StrokeSessionHelpers,
  StrokeSessionState,
  UseBrushStrokeSessionParams,
} from './types';

export function isQuickShapeEligible(
  state: StrokeSessionState,
  helpers: Pick<StrokeSessionHelpers, 'getTool'>
): boolean {
  if (!useUiStore.getState().appSettings.quickShapeEnabled) return false;
  if (!isPaintTool(helpers.getTool())) return false;
  if (state.isShiftLineStroke) return false;
  if (state.straightSnapSession.isActive()) return false;
  if (state.snapSession.getActiveAxis() !== null) return false;
  return true;
}

export function clearQuickShapeHoldTimer(state: StrokeSessionState): void {
  if (state.quickShapeHoldTimer !== null) {
    clearTimeout(state.quickShapeHoldTimer);
    state.quickShapeHoldTimer = null;
  }
}

export function cleanupQuickShapeState(
  state: StrokeSessionState,
  params: Pick<UseBrushStrokeSessionParams, 'onQuickShapePreviewChangeRef'>
): void {
  clearQuickShapeHoldTimer(state);
  if (state.quickShapeRafId !== null) {
    cancelAnimationFrame(state.quickShapeRafId);
    state.quickShapeRafId = null;
  }
  if (state.quickShapeKeyCleanup) {
    state.quickShapeKeyCleanup();
    state.quickShapeKeyCleanup = null;
  }
  const hadSession = state.quickShapeSession !== null;
  state.quickShapeSession = null;
  state.quickShapeHoldAnchor = null;
  state.quickShapeRawTravelDist = 0;
  state.quickShapeLastPointerPos = null;
  state.quickShapePendingDrag = null;
  if (hadSession) {
    params.onQuickShapePreviewChangeRef?.current?.(null);
  }
}

/**
 * Renders the current QuickShape onto the live draft canvas with the artist's active brush
 * and updates `state.allStrokePoints`, `state.dirtyRect`, and `state.touchedTiles`.
 */
export function renderQuickShapeToDraftCanvas(
  state: StrokeSessionState,
  params: UseBrushStrokeSessionParams,
  helpers: StrokeSessionHelpers,
  shape: QuickShapeGeometry
): void {
  const session = state.quickShapeSession;
  if (!session) return;

  const shapePoints = sampleQuickShapePoints(shape, session.style);
  state.allStrokePoints = shapePoints;

  const dims = params.dimensionsRef.current;
  const bs = helpers.getBrushSettings();
  const currentTool = helpers.getTool();
  const currentLayerId = params.activeLayerIdRef.current;
  const activeLayer = params.layersRef.current?.find((l) => l.id === currentLayerId);
  const mode = params.colorModeRef.current;
  const isMonoLayer = activeLayer?.expressionColor === 'monochrome';
  const isMonochrome = mode === 'monochrome' || isMonoLayer;
  const strokeColor = helpers.resolveStrokeColor(bs, false, false, isMonochrome, mode);
  const maskCanvas = params.getActiveMaskCanvas();

  const bounds = computeQuickShapeBounds(shape);
  const dualCfg = resolveDualBrushConfig(bs);
  const dualSecInfo = dualCfg ? buildSecondaryBrushSettings(bs, dualCfg) : null;
  const scatterFactor = Math.max(0, bs.dynamics?.scatter ?? 0, dualCfg?.scatter ?? 0);
  const maxBrushDim = Math.max(session.style.width, bs.size || 10, dualSecInfo?.settings.size || 0);
  const strokeHardness = isMonochrome ? 1.0 : bs.hardness ?? 1.0;
  const blurMargin = (1 - strokeHardness) * (maxBrushDim * 1.5);
  const pad = Math.max(32, Math.ceil(maxBrushDim * (2.8 + scatterFactor * 2) + blurMargin + 32));

  state.dirtyRect = {
    minX: Math.max(0, Math.floor(bounds.minX - pad)),
    minY: Math.max(0, Math.floor(bounds.minY - pad)),
    maxX: Math.min(dims.width, Math.ceil(bounds.maxX + pad)),
    maxY: Math.min(dims.height, Math.ceil(bounds.maxY + pad)),
  };
  state.touchedTiles.clear();
  helpers.markTouchedTiles(
    state.dirtyRect.minX,
    state.dirtyRect.minY,
    state.dirtyRect.maxX,
    state.dirtyRect.maxY
  );

  const draftCanvas = params.effectiveDraftCanvasRef?.current as
    | DraftCanvasElement
    | null
    | undefined;
  if (!draftCanvas) return;
  const draftCtx = getGpu2DContext(draftCanvas);
  if (!draftCtx) return;

  if (draftCanvas.__clipSaved) {
    try {
      draftCtx.restore();
    } catch {
      // Ignore restore underflow
    }
    draftCanvas.__clipSaved = false;
  }

  const draftScale = draftCanvas.__draftScale ?? 1.0;
  const docRect = draftCanvas.__draftDocRect;
  const visMinX = docRect ? docRect.x : 0;
  const visMinY = docRect ? docRect.y : 0;

  draftCtx.resetTransform();
  draftCtx.clearRect(0, 0, draftCanvas.width, draftCanvas.height);
  draftCtx.setTransform(
    draftScale,
    0,
    0,
    draftScale,
    -visMinX * draftScale,
    -visMinY * draftScale
  );
  draftCtx.save();
  draftCanvas.__clipSaved = true;
  draftCtx.beginPath();
  draftCtx.rect(0, 0, dims.width, dims.height);
  draftCtx.clip();
  applySelectionCanvasClip(draftCtx, params.selectionRef.current);

  const effectiveOpacitySensor = helpers.resolveEffectiveOpacitySensor(bs, isMonochrome, false);
  const liveAA = helpers.resolveLiveAntiAlias(bs, isMonochrome, draftScale);
  const allowGpuMono =
    isMonochrome && (bs.antiAlias ?? 2) !== 0 && bs.useGpu !== false;
  const draftBs: BrushSettings = {
    ...bs,
    ...(effectiveOpacitySensor && !bs.opacitySensor
      ? { opacitySensor: effectiveOpacitySensor }
      : {}),
    opacity: 1.0,
    isTransparentInk: false,
    wetEdge: 0,
    brushCombineMode: undefined,
    postCorrection: 0,
    taper: undefined,
    antiAlias: liveAA ?? bs.antiAlias,
    color: bs.isTransparentInk ? '#000000' : strokeColor,
  };

  renderCompleteStroke(
    draftCtx,
    shapePoints,
    draftBs,
    currentTool,
    isMonochrome ? 'monochrome' : mode,
    false,
    maskCanvas || undefined,
    false,
    state.layerPixelSampler || undefined,
    allowGpuMono
  );

  draftCanvas.__draftHasContent = true;
  draftCanvas.__draftFrameDirtyRect = null;
  draftCanvas.__draftForceFullUpload = true;
  draftCanvas.__draftVersion = (draftCanvas.__draftVersion || 0) + 1;
  params.activeTileGridRef.current.notifyChange(true);
}

/**
 * Attempts to snap the current freehand stroke into a QuickShape after the stylus dwell timer fires.
 */
export function tryActivateQuickShape(
  state: StrokeSessionState,
  params: UseBrushStrokeSessionParams,
  helpers: StrokeSessionHelpers
): boolean {
  state.quickShapeHoldTimer = null;
  if (!params.isDrawingRef.current || state.quickShapeSession) return false;
  if (!isQuickShapeEligible(state, helpers)) return false;

  // Flush any buffered samples so recognition sees the full stroke
  if (state.drawRafId !== null) {
    cancelAnimationFrame(state.drawRafId);
    state.drawRafId = null;
  }
  helpers.flushPendingPoints(true);

  const zoom = Math.max(0.1, params.zoomRef.current || 1.0);
  const holdToleranceDoc = QUICK_SHAPE_HOLD_TOLERANCE_SCREEN_PX / zoom;
  const recognition = recognizeQuickShape(state.allStrokePoints, holdToleranceDoc);
  if (!recognition) return false;

  // Soft click acoustic & tactile feedback
  playQuickShapeSnapClick();

  helpers.clearPredictedCanvas();
  // Clean up incremental live-stroke state; QuickShape renders & commits via renderCompleteStroke
  if (state.naturalPaintSession) {
    state.naturalPaintSession.finishAndDispose();
    state.naturalPaintSession = null;
  }
  state.ribbonSession = null;
  state.dualSecondaryRibbonSession = null;
  resetAndClearOffscreenDraftCanvas(state.rawDraftCanvas as DraftCanvasElement | null);
  resetAndClearOffscreenDraftCanvas(state.dualPrimaryCanvas as DraftCanvasElement | null);
  resetAndClearOffscreenDraftCanvas(state.dualSecondaryCanvas as DraftCanvasElement | null);
  state.frameGpuDabs.length = 0;
  state.dualFrameSecondaryGpuDabs.length = 0;

  const bs = helpers.getBrushSettings();
  const style = extractQuickShapeStrokeStyle(state.allStrokePoints, bs.size || 10);
  const lastPt = state.allStrokePoints[state.allStrokePoints.length - 1];
  const snapPenPos = state.quickShapeLastPointerPos
    ? { x: state.quickShapeLastPointerPos.x, y: state.quickShapeLastPointerPos.y }
    : { x: lastPt.x, y: lastPt.y };

  const session = createQuickShapeSession(recognition.shape, snapPenPos, style);
  state.quickShapeSession = session;

  // Apply initial modifier state if Shift or Alt is already held at snap time
  if (
    state.quickShapeLastPointerPos &&
    (state.quickShapeLastPointerPos.shiftKey || state.quickShapeLastPointerPos.altKey)
  ) {
    updateQuickShapeFromDrag(
      session,
      snapPenPos,
      {
        shiftKey: state.quickShapeLastPointerPos.shiftKey,
        altKey: state.quickShapeLastPointerPos.altKey,
      },
      zoom
    );
  }

  // Listen for Shift / Alt modifier toggles and Escape cancel while pen is held down
  if (typeof window !== 'undefined') {
    const handleKeyChange = (ev: KeyboardEvent) => {
      if (!state.quickShapeSession || !params.isDrawingRef.current) return;
      if (ev.type === 'keydown' && ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        helpers.abortActiveStroke();
        return;
      }
      if (ev.key === 'Shift' || ev.key === 'Alt') {
        const pos = state.quickShapeLastPointerPos ?? {
          x: state.quickShapeSession.snapPenPos.x,
          y: state.quickShapeSession.snapPenPos.y,
          shiftKey: false,
          altKey: false,
        };
        const nextPos = {
          x: pos.x,
          y: pos.y,
          shiftKey: ev.shiftKey,
          altKey: ev.altKey,
        };
        state.quickShapeLastPointerPos = nextPos;
        scheduleQuickShapeDragUpdate(state, params, helpers, nextPos);
      }
    };
    window.addEventListener('keydown', handleKeyChange, true);
    window.addEventListener('keyup', handleKeyChange, true);
    state.quickShapeKeyCleanup = () => {
      window.removeEventListener('keydown', handleKeyChange, true);
      window.removeEventListener('keyup', handleKeyChange, true);
    };
  }

  renderQuickShapeToDraftCanvas(state, params, helpers, session.currentShape);
  params.onQuickShapePreviewChangeRef?.current?.(buildQuickShapePreview(session));
  return true;
}

/**
 * Updates the spatial dwell anchor and arms/resets the ~350ms hold timer during freehand drawing.
 * Tolerates minor stylus micro-jitter inside `QUICK_SHAPE_HOLD_TOLERANCE_SCREEN_PX` without resetting.
 */
export function updateQuickShapeHoldMonitor(
  state: StrokeSessionState,
  params: UseBrushStrokeSessionParams,
  helpers: StrokeSessionHelpers,
  cx: number,
  cy: number,
  shiftKey: boolean,
  altKey: boolean
): void {
  const prevPos = state.quickShapeLastPointerPos;
  if (prevPos) {
    state.quickShapeRawTravelDist += Math.hypot(cx - prevPos.x, cy - prevPos.y);
  } else if (state.allStrokePoints.length > 0) {
    const p0 = state.allStrokePoints[0];
    state.quickShapeRawTravelDist += Math.hypot(cx - p0.x, cy - p0.y);
  }
  state.quickShapeLastPointerPos = { x: cx, y: cy, shiftKey, altKey };

  if (state.quickShapeSession) return;
  if (!isQuickShapeEligible(state, helpers)) {
    clearQuickShapeHoldTimer(state);
    state.quickShapeHoldAnchor = null;
    return;
  }

  // Require sufficient stroke extent before arming hold detection
  const approxLen = Math.max(state.strokeTotalDistance, state.quickShapeRawTravelDist);
  if (approxLen < QUICK_SHAPE_MIN_STROKE_LENGTH_DOC) {
    clearQuickShapeHoldTimer(state);
    state.quickShapeHoldAnchor = { x: cx, y: cy };
    return;
  }

  const zoom = Math.max(0.1, params.zoomRef.current || 1.0);
  const holdToleranceDoc = QUICK_SHAPE_HOLD_TOLERANCE_SCREEN_PX / zoom;
  const anchor = state.quickShapeHoldAnchor;

  if (!anchor || Math.hypot(cx - anchor.x, cy - anchor.y) > holdToleranceDoc) {
    state.quickShapeHoldAnchor = { x: cx, y: cy };
    clearQuickShapeHoldTimer(state);
    state.quickShapeHoldTimer = setTimeout(() => {
      tryActivateQuickShape(state, params, helpers);
    }, QUICK_SHAPE_HOLD_MS);
  } else if (state.quickShapeHoldTimer === null) {
    state.quickShapeHoldTimer = setTimeout(() => {
      tryActivateQuickShape(state, params, helpers);
    }, QUICK_SHAPE_HOLD_MS);
  }
}

export function flushPendingQuickShapeDrag(
  state: StrokeSessionState,
  params: UseBrushStrokeSessionParams,
  helpers: StrokeSessionHelpers
): void {
  state.quickShapeRafId = null;
  const session = state.quickShapeSession;
  const pending = state.quickShapePendingDrag;
  state.quickShapePendingDrag = null;
  if (!session || !pending || !params.isDrawingRef.current) return;

  const zoom = Math.max(0.1, params.zoomRef.current || 1.0);
  const nextShape = updateQuickShapeFromDrag(
    session,
    { x: pending.x, y: pending.y },
    { shiftKey: pending.shiftKey, altKey: pending.altKey },
    zoom
  );
  renderQuickShapeToDraftCanvas(state, params, helpers, nextShape);
  params.onQuickShapePreviewChangeRef?.current?.(buildQuickShapePreview(session));
}

export function scheduleQuickShapeDragUpdate(
  state: StrokeSessionState,
  params: UseBrushStrokeSessionParams,
  helpers: StrokeSessionHelpers,
  drag: { x: number; y: number; shiftKey: boolean; altKey: boolean }
): void {
  state.quickShapePendingDrag = drag;
  if (state.quickShapeRafId === null) {
    state.quickShapeRafId = requestAnimationFrame(() => {
      flushPendingQuickShapeDrag(state, params, helpers);
    });
  }
}
