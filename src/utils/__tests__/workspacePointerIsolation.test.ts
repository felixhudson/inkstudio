import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  NativeTabletBridgeState,
  processNativeTabletBatch,
} from '../../hooks/drawing/brushStrokeSession/nativeTabletBridge';
import { NativeTabletSample } from '../nativeTabletInput';
import {
  acquireWorkspaceInteractionLock,
  getActiveWorkspaceInteractionReasons,
  isWorkspaceInteractionActive,
  releaseAllWorkspaceInteractionLocks,
} from '../workspacePointerGuard';
import { runPointerDown } from '../../hooks/drawing/brushStrokeSession/pointerDownHandler';

const makeSample = (overrides: Partial<NativeTabletSample>): NativeTabletSample => ({
  clientX: 200,
  clientY: 200,
  pressure: 0.5,
  tiltX: 0,
  tiltY: 0,
  twist: 0,
  timestamp: 1000,
  buttons: 1,
  phase: 2,
  backend: 2,
  ...overrides,
});

describe('Workspace Pointer Guard (zero-rerender UI drag isolation)', () => {
  beforeEach(() => {
    releaseAllWorkspaceInteractionLocks();
  });

  afterEach(() => {
    releaseAllWorkspaceInteractionLocks();
  });

  it('tracks overlapping UI interaction locks, toggles data-workspace-interacting, and releases idempotently', () => {
    const attrs = new Map<string, string>();
    const prevDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        removeAttribute: (k: string) => attrs.delete(k),
      },
      addEventListener: () => {},
    };

    try {
      expect(isWorkspaceInteractionActive()).toBe(false);

      const releaseTab = acquireWorkspaceInteractionLock('pointer-tab-drag');
      expect(isWorkspaceInteractionActive()).toBe(true);
      expect(attrs.get('data-workspace-interacting')).toBe('true');
      expect(getActiveWorkspaceInteractionReasons()).toEqual(['pointer-tab-drag']);

      const releaseResize = acquireWorkspaceInteractionLock('dock-col-resize');
      expect(getActiveWorkspaceInteractionReasons()).toEqual([
        'pointer-tab-drag',
        'dock-col-resize',
      ]);

      // Releasing one lock keeps guard active; double-releasing is a safe no-op
      releaseTab();
      releaseTab();
      expect(isWorkspaceInteractionActive()).toBe(true);
      expect(attrs.get('data-workspace-interacting')).toBe('true');

      releaseResize();
      expect(isWorkspaceInteractionActive()).toBe(false);
      expect(attrs.has('data-workspace-interacting')).toBe(false);
    } finally {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });

  it('releases all locks via releaseAllWorkspaceInteractionLocks so canvas can never stay stuck', () => {
    acquireWorkspaceInteractionLock('floating-panel-drag');
    acquireWorkspaceInteractionLock('chrome-scrollbar-drag');
    expect(isWorkspaceInteractionActive()).toBe(true);

    releaseAllWorkspaceInteractionLocks();
    expect(isWorkspaceInteractionActive()).toBe(false);
    expect(getActiveWorkspaceInteractionReasons()).toEqual([]);
  });
});

describe('Native Tablet Bridge Pointer Isolation (UI drag -> canvas crossing)', () => {
  beforeEach(() => {
    releaseAllWorkspaceInteractionLocks();
  });

  afterEach(() => {
    releaseAllWorkspaceInteractionLocks();
  });

  it('blocks phase=2 canvas stroke recovery when phase=1 started outside canvas until phase=3 pen-up', () => {
    const bridge: NativeTabletBridgeState = {
      nativeStrokeActive: false,
      prevToolBeforeEraserFlip: null,
      contactBlockedUntilPenUp: false,
    };
    const modKeys = { shift: false, alt: false };
    const onPointerDown = vi.fn();
    const onPointerMove = vi.fn();
    const onPointerUp = vi.fn();
    const onHover = vi.fn();

    // Canvas viewport starts at x >= 260 (left dock occupies x < 260)
    const cb = {
      getTool: () => 'brush' as const,
      selectTool: vi.fn(),
      isDisabled: () => isWorkspaceInteractionActive(),
      isPointOverCanvasViewport: (x: number, y: number) => x >= 260 && y >= 60,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onHover,
    };

    // Stylus touches down on left dock tab (x=120), then drags right across the canvas (x=320, 420)
    processNativeTabletBatch(
      [
        makeSample({ phase: 1, clientX: 120, clientY: 140, pressure: 0.55, buttons: 1, timestamp: 100 }),
        makeSample({ phase: 2, clientX: 240, clientY: 140, pressure: 0.55, buttons: 1, timestamp: 104 }),
        makeSample({ phase: 2, clientX: 320, clientY: 160, pressure: 0.6, buttons: 1, timestamp: 108 }),
        makeSample({ phase: 2, clientX: 420, clientY: 180, pressure: 0.62, buttons: 1, timestamp: 112 }),
      ],
      bridge,
      modKeys,
      cb
    );

    expect(bridge.nativeStrokeActive).toBe(false);
    expect(bridge.contactBlockedUntilPenUp).toBe(true);
    expect(onPointerDown).not.toHaveBeenCalled();
    expect(onPointerMove).not.toHaveBeenCalled();

    // Pen lifts (phase=3) -> clears contact block without emitting bogus pointerUp
    processNativeTabletBatch(
      [makeSample({ phase: 3, clientX: 420, clientY: 180, pressure: 0, buttons: 0, timestamp: 120 })],
      bridge,
      modKeys,
      cb
    );
    expect(bridge.contactBlockedUntilPenUp).toBe(false);
    expect(onPointerUp).not.toHaveBeenCalled();

    // Next genuine stylus touch inside canvas paints normally
    processNativeTabletBatch(
      [
        makeSample({ phase: 1, clientX: 400, clientY: 220, pressure: 0.45, buttons: 1, timestamp: 200 }),
        makeSample({ phase: 2, clientX: 415, clientY: 230, pressure: 0.5, buttons: 1, timestamp: 204 }),
      ],
      bridge,
      modKeys,
      cb
    );
    expect(bridge.nativeStrokeActive).toBe(true);
    expect(onPointerDown).toHaveBeenCalledTimes(1);
    expect(onPointerMove).toHaveBeenCalledTimes(1);
  });

  it('suppresses native strokes while workspace interaction lock is held and blocks phase=2 recovery even if lock releases mid-contact', () => {
    const bridge: NativeTabletBridgeState = {
      nativeStrokeActive: false,
      prevToolBeforeEraserFlip: null,
      contactBlockedUntilPenUp: false,
    };
    const modKeys = { shift: false, alt: false };
    const onPointerDown = vi.fn();
    const onPointerMove = vi.fn();
    const onPointerUp = vi.fn();
    const onHover = vi.fn();

    const cb = {
      getTool: () => 'brush' as const,
      selectTool: vi.fn(),
      isDisabled: () => isWorkspaceInteractionActive(),
      isPointOverCanvasViewport: () => true,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onHover,
    };

    const release = acquireWorkspaceInteractionLock('floating-panel-drag');

    // Pen down during floating panel drag (even if coords overlap canvas)
    processNativeTabletBatch(
      [
        makeSample({ phase: 1, clientX: 500, clientY: 300, pressure: 0.5, buttons: 1, timestamp: 100 }),
        makeSample({ phase: 2, clientX: 520, clientY: 310, pressure: 0.5, buttons: 1, timestamp: 104 }),
      ],
      bridge,
      modKeys,
      cb
    );
    expect(onPointerDown).not.toHaveBeenCalled();
    expect(bridge.contactBlockedUntilPenUp).toBe(true);

    // Even if the UI lock releases before native phase=3 arrives, still blocked until pen-up
    release();
    processNativeTabletBatch(
      [makeSample({ phase: 2, clientX: 540, clientY: 320, pressure: 0.5, buttons: 1, timestamp: 108 })],
      bridge,
      modKeys,
      cb
    );
    expect(onPointerDown).not.toHaveBeenCalled();

    // Pen-up clears block; next pen-down paints normally
    processNativeTabletBatch(
      [
        makeSample({ phase: 3, clientX: 540, clientY: 320, pressure: 0, buttons: 0, timestamp: 112 }),
        makeSample({ phase: 1, clientX: 560, clientY: 340, pressure: 0.4, buttons: 1, timestamp: 140 }),
      ],
      bridge,
      modKeys,
      cb
    );
    expect(onPointerDown).toHaveBeenCalledTimes(1);
    expect(bridge.nativeStrokeActive).toBe(true);
  });

  it('blocks missed-down phase=2 recovery if contact began outside canvas without a phase=1 packet', () => {
    const bridge: NativeTabletBridgeState = {
      nativeStrokeActive: false,
      prevToolBeforeEraserFlip: null,
      contactBlockedUntilPenUp: false,
    };
    const modKeys = { shift: false, alt: false };
    const onPointerDown = vi.fn();

    const cb = {
      getTool: () => 'brush' as const,
      selectTool: vi.fn(),
      isDisabled: () => false,
      isPointOverCanvasViewport: (x: number) => x >= 300,
      onPointerDown,
      onPointerMove: vi.fn(),
      onPointerUp: vi.fn(),
      onHover: vi.fn(),
    };

    processNativeTabletBatch(
      [
        // First packet arrives on scrollbar/splitter outside canvas
        makeSample({ phase: 2, clientX: 260, clientY: 200, pressure: 0.4, buttons: 1, timestamp: 100 }),
        // Slides onto canvas while still contacting
        makeSample({ phase: 2, clientX: 350, clientY: 200, pressure: 0.45, buttons: 1, timestamp: 104 }),
      ],
      bridge,
      modKeys,
      cb
    );

    expect(onPointerDown).not.toHaveBeenCalled();
    expect(bridge.nativeStrokeActive).toBe(false);
    expect(bridge.contactBlockedUntilPenUp).toBe(true);
  });

  it('short-circuits DOM runPointerDown immediately when a workspace interaction lock is active', () => {
    const release = acquireWorkspaceInteractionLock('dock-col-resize');
    const preventDefault = vi.fn();
    const state = {} as unknown as Parameters<typeof runPointerDown>[0];
    const params = {
      disabled: false,
      activeLayerLockedRef: { current: false },
      activeLayerVisibleRef: { current: true },
    } as unknown as Parameters<typeof runPointerDown>[1];
    const helpers = {
      getTool: () => 'brush',
    } as unknown as Parameters<typeof runPointerDown>[2];

    const syntheticEvent = {
      button: 0,
      clientX: 400,
      clientY: 300,
      pointerType: 'pen',
      preventDefault,
    } as unknown as Parameters<typeof runPointerDown>[3];

    try {
      runPointerDown(state, params, helpers, syntheticEvent);
      expect(preventDefault).not.toHaveBeenCalled();
    } finally {
      release();
    }
  });
});
