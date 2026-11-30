import React, { useEffect, useRef } from 'react';
import type { CollabPeer } from '../../types/multiplayer';
import type { CanvasNavigationHandle } from '../../hooks/useCanvasNavigation';
import type { PeerCursorStore } from '../../utils/peerCursorStore';

/**
 * Exponential smoothing rate constant (s^-1).
 * Frame-rate independent: alpha = 1 - exp(-LAMBDA * dt).
 * At 60Hz (dt=16.7ms), alpha ~= 0.41; reaches 99% of target in ~140ms while
 * smoothing out 30–40Hz network packet jitter without feeling floaty.
 */
export const PEER_CURSOR_SMOOTH_LAMBDA = 32;
const CURSOR_CONVERGE_EPSILON = 0.15;
const MIN_DT_SEC = 0.001;
const MAX_DT_SEC = 0.1;

interface CursorAnimState {
  currentX: number;
  currentY: number;
  targetX: number;
  targetY: number;
  isDrawing: boolean;
  initialized: boolean;
  visible: boolean;
}

interface CursorDomNodes {
  root: HTMLDivElement | null;
  pill: HTMLDivElement | null;
  drawingDot: HTMLSpanElement | null;
}

export interface RemotePeerCursorsOverlayProps {
  peers: CollabPeer[];
  peerCursorStore?: PeerCursorStore;
  navigation?: CanvasNavigationHandle;
  liveFlipX: boolean;
  liveFlipY: boolean;
}

/**
 * Computes one frame-rate-independent exponential smoothing step toward a target coordinate.
 * Exported for deterministic unit testing.
 */
export function stepExponentialCursorSmoothing(
  currentX: number,
  currentY: number,
  targetX: number,
  targetY: number,
  dtSeconds: number,
  lambda: number = PEER_CURSOR_SMOOTH_LAMBDA
): { x: number; y: number; settled: boolean } {
  const dx = targetX - currentX;
  const dy = targetY - currentY;
  if (Math.abs(dx) <= CURSOR_CONVERGE_EPSILON && Math.abs(dy) <= CURSOR_CONVERGE_EPSILON) {
    return { x: targetX, y: targetY, settled: true };
  }
  const clampedDt = Math.max(MIN_DT_SEC, Math.min(MAX_DT_SEC, dtSeconds));
  const alpha = 1 - Math.exp(-lambda * clampedDt);
  const nextX = currentX + dx * alpha;
  const nextY = currentY + dy * alpha;
  const settled =
    Math.abs(targetX - nextX) <= CURSOR_CONVERGE_EPSILON &&
    Math.abs(targetY - nextY) <= CURSOR_CONVERGE_EPSILON;
  return {
    x: settled ? targetX : nextX,
    y: settled ? targetY : nextY,
    settled,
  };
}

/**
 * Memoized zero-rerender overlay for remote peer ghost cursors.
 * React only reconciles when the low-frequency `peers` roster changes (join/leave/name/color).
 * All 40–60 Hz cursor motion runs in a single auto-sleeping requestAnimationFrame loop mutating
 * GPU-composited `transform: translate3d(x, y, 0)` directly on DOM nodes.
 */
export const RemotePeerCursorsOverlay: React.FC<RemotePeerCursorsOverlayProps> = React.memo(
  ({ peers, peerCursorStore, navigation, liveFlipX, liveFlipY }) => {
    const domNodesRef = useRef<Map<string, CursorDomNodes>>(new Map());
    const animStateRef = useRef<Map<string, CursorAnimState>>(new Map());
    const rafIdRef = useRef<number | null>(null);
    const lastFrameTsRef = useRef<number>(0);
    const flipRef = useRef<{ x: boolean; y: boolean }>({ x: liveFlipX, y: liveFlipY });

    const applyPillFlipAll = (flipX: boolean, flipY: boolean) => {
      flipRef.current.x = flipX;
      flipRef.current.y = flipY;
      const pillTransform = `scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`;
      domNodesRef.current.forEach((nodes) => {
        if (nodes.pill) {
          nodes.pill.style.transform = pillTransform;
        }
      });
    };

    const writeNodeDom = (nodes: CursorDomNodes | undefined, anim: CursorAnimState) => {
      if (!nodes?.root) return;
      if (!anim.visible) {
        if (nodes.root.style.display !== 'none') {
          nodes.root.style.display = 'none';
        }
        return;
      }
      if (nodes.root.style.display === 'none') {
        nodes.root.style.display = '';
      }
      nodes.root.style.transform = `translate3d(${anim.currentX}px, ${anim.currentY}px, 0)`;
      if (nodes.drawingDot) {
        const nextDisplay = anim.isDrawing ? '' : 'none';
        if (nodes.drawingDot.style.display !== nextDisplay) {
          nodes.drawingDot.style.display = nextDisplay;
        }
      }
    };

    const cancelLoop = () => {
      if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafIdRef.current);
      }
      rafIdRef.current = null;
    };

    const stepFrame = (ts: number) => {
      rafIdRef.current = null;
      const rawDt =
        lastFrameTsRef.current > 0 && ts > lastFrameTsRef.current
          ? (ts - lastFrameTsRef.current) / 1000
          : 1 / 60;
      const dtSec = Math.max(MIN_DT_SEC, Math.min(MAX_DT_SEC, rawDt));
      lastFrameTsRef.current = ts;

      let needsAnotherFrame = false;

      animStateRef.current.forEach((anim, key) => {
        const nodes = domNodesRef.current.get(key);
        if (!anim.visible) {
          writeNodeDom(nodes, anim);
          return;
        }
        const stepped = stepExponentialCursorSmoothing(
          anim.currentX,
          anim.currentY,
          anim.targetX,
          anim.targetY,
          dtSec
        );
        anim.currentX = stepped.x;
        anim.currentY = stepped.y;
        writeNodeDom(nodes, anim);
        if (!stepped.settled) {
          needsAnotherFrame = true;
        }
      });

      if (needsAnotherFrame && typeof requestAnimationFrame === 'function') {
        rafIdRef.current = requestAnimationFrame(stepFrame);
      } else {
        lastFrameTsRef.current = 0;
      }
    };

    const ensureLoopScheduled = () => {
      if (rafIdRef.current !== null) return;
      if (typeof requestAnimationFrame === 'function') {
        rafIdRef.current = requestAnimationFrame(stepFrame);
      } else {
        // Headless fallback without requestAnimationFrame: snap immediately
        animStateRef.current.forEach((anim, key) => {
          anim.currentX = anim.targetX;
          anim.currentY = anim.targetY;
          writeNodeDom(domNodesRef.current.get(key), anim);
        });
      }
    };

    const syncPeerFromStore = (key: string) => {
      const storeEntry = peerCursorStore?.cursors.get(key);
      if (!storeEntry || !Number.isFinite(storeEntry.x) || !Number.isFinite(storeEntry.y)) {
        const existingAnim = animStateRef.current.get(key);
        if (existingAnim) {
          existingAnim.visible = false;
          existingAnim.isDrawing = false;
          writeNodeDom(domNodesRef.current.get(key), existingAnim);
        }
        return;
      }

      let anim = animStateRef.current.get(key);
      if (!anim) {
        anim = {
          currentX: storeEntry.x,
          currentY: storeEntry.y,
          targetX: storeEntry.x,
          targetY: storeEntry.y,
          isDrawing: storeEntry.isDrawing,
          initialized: true,
          visible: true,
        };
        animStateRef.current.set(key, anim);
        // Apply initial position immediately so newly visible cursors don't sweep from (0, 0)
        writeNodeDom(domNodesRef.current.get(key), anim);
        return;
      }

      if (!anim.initialized || !anim.visible) {
        anim.currentX = storeEntry.x;
        anim.currentY = storeEntry.y;
        anim.targetX = storeEntry.x;
        anim.targetY = storeEntry.y;
        anim.isDrawing = storeEntry.isDrawing;
        anim.initialized = true;
        anim.visible = true;
        writeNodeDom(domNodesRef.current.get(key), anim);
        return;
      }

      anim.targetX = storeEntry.x;
      anim.targetY = storeEntry.y;
      anim.isDrawing = storeEntry.isDrawing;
      // Update drawing pulse dot immediately without waiting for motion convergence
      const nodes = domNodesRef.current.get(key);
      if (nodes?.drawingDot) {
        const nextDisplay = anim.isDrawing ? '' : 'none';
        if (nodes.drawingDot.style.display !== nextDisplay) {
          nodes.drawingDot.style.display = nextDisplay;
        }
      }
      ensureLoopScheduled();
    };

    // Sync nametag flip transform when React flip props change
    useEffect(() => {
      if (peers.length === 0) return;
      applyPillFlipAll(liveFlipX, liveFlipY);
    }, [peers.length, liveFlipX, liveFlipY]);

    // Also follow live zero-rerender camera flip updates (e.g. view flip / Follow Camera)
    useEffect(() => {
      if (peers.length === 0 || !navigation) return;
      const cam = navigation.getCameraState();
      applyPillFlipAll(cam.flipX, cam.flipY);
      return navigation.subscribeCamera((nextCam) => {
        if (nextCam.flipX !== flipRef.current.x || nextCam.flipY !== flipRef.current.y) {
          applyPillFlipAll(nextCam.flipX, nextCam.flipY);
        }
      });
    }, [peers.length, navigation]);

    // Prune anim states for departed peers & hydrate initial positions for newly mounted peers
    useEffect(() => {
      if (peers.length === 0) {
        cancelLoop();
        animStateRef.current.clear();
        domNodesRef.current.clear();
        return;
      }

      const activeKeys = new Set<string>();
      for (let i = 0; i < peers.length; i++) {
        const peer = peers[i];
        const key = String(peer.id);
        activeKeys.add(key);

        if (peerCursorStore) {
          syncPeerFromStore(key);
        } else if (
          typeof peer.x === 'number' &&
          Number.isFinite(peer.x) &&
          typeof peer.y === 'number' &&
          Number.isFinite(peer.y)
        ) {
          // Legacy fallback when no peerCursorStore is provided (e.g. standalone mocks)
          const anim: CursorAnimState = {
            currentX: peer.x,
            currentY: peer.y,
            targetX: peer.x,
            targetY: peer.y,
            isDrawing: Boolean(peer.isDrawing),
            initialized: true,
            visible: true,
          };
          animStateRef.current.set(key, anim);
          writeNodeDom(domNodesRef.current.get(key), anim);
        }
      }

      // Remove stale anim states for peers no longer in roster
      for (const existingKey of Array.from(animStateRef.current.keys())) {
        if (!activeKeys.has(existingKey)) {
          animStateRef.current.delete(existingKey);
        }
      }

      // Apply current flip transform to newly mounted nametag pills
      applyPillFlipAll(flipRef.current.x, flipRef.current.y);
    }, [peers, peerCursorStore]);

    // Subscribe to zero-rerender peerCursorStore updates (only active while peers exist)
    useEffect(() => {
      if (peers.length === 0 || !peerCursorStore) {
        cancelLoop();
        return;
      }

      const unsubscribe = peerCursorStore.subscribe((changedKey) => {
        if (changedKey === null) {
          animStateRef.current.forEach((anim, key) => {
            anim.visible = false;
            anim.isDrawing = false;
            writeNodeDom(domNodesRef.current.get(key), anim);
          });
          cancelLoop();
          return;
        }
        syncPeerFromStore(changedKey);
      });

      return () => {
        unsubscribe();
        cancelLoop();
      };
    }, [peers.length > 0, peerCursorStore]);

    if (peers.length === 0) {
      return null;
    }

    const initialFlipTransform = `scale(${liveFlipX ? -1 : 1}, ${liveFlipY ? -1 : 1})`;

    return (
      <>
        {peers.map((peer) => {
          const key = String(peer.id);
          return (
            <div
              key={`peer-cursor-${key}`}
              data-testid={`peer-cursor-${key}`}
              ref={(el) => {
                if (el) {
                  const existing = domNodesRef.current.get(key) ?? {
                    root: null,
                    pill: null,
                    drawingDot: null,
                  };
                  existing.root = el;
                  domNodesRef.current.set(key, existing);
                  const anim = animStateRef.current.get(key);
                  if (anim) writeNodeDom(existing, anim);
                } else {
                  const existing = domNodesRef.current.get(key);
                  if (existing) {
                    existing.root = null;
                    if (!existing.pill && !existing.drawingDot) {
                      domNodesRef.current.delete(key);
                    }
                  }
                }
              }}
              className="absolute top-0 left-0 pointer-events-none z-25 select-none"
              style={{
                display: 'none',
                transform: 'translate3d(0px, 0px, 0)',
                willChange: 'transform',
              }}
            >
              {/* Colored Cursor Ring centered on exact (x, y) */}
              <div
                className="w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-md"
                style={{ backgroundColor: peer.color }}
              />
              {/* Floating Nametag Pill */}
              <div
                data-testid={`peer-cursor-pill-${key}`}
                ref={(el) => {
                  const existing = domNodesRef.current.get(key);
                  if (existing) {
                    existing.pill = el;
                    if (el) {
                      el.style.transform = `scale(${flipRef.current.x ? -1 : 1}, ${flipRef.current.y ? -1 : 1})`;
                    } else if (!existing.root && !existing.drawingDot) {
                      domNodesRef.current.delete(key);
                    }
                  } else if (el) {
                    domNodesRef.current.set(key, { root: null, pill: el, drawingDot: null });
                    el.style.transform = `scale(${flipRef.current.x ? -1 : 1}, ${flipRef.current.y ? -1 : 1})`;
                  }
                }}
                className="absolute top-2.5 left-2 px-1.5 py-0.5 rounded text-[10px] font-semibold text-white shadow-lg whitespace-nowrap flex items-center space-x-1 pointer-events-none"
                style={{
                  backgroundColor: peer.color,
                  transform: initialFlipTransform,
                }}
              >
                <span>{peer.name}</span>
                <span
                  data-testid={`peer-cursor-drawing-dot-${key}`}
                  ref={(el) => {
                    const existing = domNodesRef.current.get(key);
                    if (existing) {
                      existing.drawingDot = el;
                      if (el) {
                        const anim = animStateRef.current.get(key);
                        if (anim) {
                          el.style.display = anim.isDrawing ? '' : 'none';
                        }
                      } else if (!existing.root && !existing.pill) {
                        domNodesRef.current.delete(key);
                      }
                    } else if (el) {
                      domNodesRef.current.set(key, { root: null, pill: null, drawingDot: el });
                      const anim = animStateRef.current.get(key);
                      if (anim) {
                        el.style.display = anim.isDrawing ? '' : 'none';
                      }
                    }
                  }}
                  className="w-1.5 h-1.5 rounded-full bg-white animate-pulse"
                  style={{ display: 'none' }}
                />
              </div>
            </div>
          );
        })}
      </>
    );
  }
);

RemotePeerCursorsOverlay.displayName = 'RemotePeerCursorsOverlay';
