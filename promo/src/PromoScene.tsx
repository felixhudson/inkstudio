import React, { useMemo } from 'react';
import {
  BuiltInAccentPigmentId,
  ChromeStyle,
  CornerRadiusPreset,
} from '@ink/types/appearance';
import {
  CANVAS_RECT,
  FPS,
  FRAME_H,
  FRAME_W,
  clamp,
  easeArch,
  easeSineInOut,
  easeSnap,
  invLerp,
  lerp,
  rangeProgress,
} from './math';
import {
  ACT4_PERMUTATIONS,
  STUDIO_DEFAULT_ILLUSTRATION,
  STUDIO_FOCUS_HUD,
  STUDIO_LEFT_HANDED_SUMI,
  STUDIO_MANGA_COCKPIT,
  STUDIO_MINIMALIST_TABLET,
  STUDIO_PHOTOSHOP_PAPER,
  STUDIO_PURE_CANVAS,
  buildAct3LiveStudio,
  resolveStudio,
} from './studioConfigs';
import { Act3LiveControls, StudioMotionOffsets, StudioShell } from './components/StudioShell';

const MERI_ART_URL = '/assets/meri_ink_2x.png';
const APP_ICON_URL = '/assets/app-icon.png';

/** Subtle 1px architectural corner registration crop marks (+) */
const RegistrationMarks: React.FC<{ color: string; opacity?: number }> = ({ color, opacity = 1 }) => {
  const inset = 44;
  const arm = 8;
  const corners = [
    { x: inset, y: inset },
    { x: FRAME_W - inset, y: inset },
    { x: inset, y: FRAME_H - inset },
    { x: FRAME_W - inset, y: FRAME_H - inset },
  ];
  return (
    <svg
      width={FRAME_W}
      height={FRAME_H}
      viewBox={`0 0 ${FRAME_W} ${FRAME_H}`}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', opacity }}
    >
      {corners.map((c, idx) => (
        <g key={idx} stroke={color} strokeWidth="1" shapeRendering="crispEdges">
          <line x1={c.x - arm} y1={c.y} x2={c.x + arm} y2={c.y} />
          <line x1={c.x} y1={c.y - arm} x2={c.x} y2={c.y + arm} />
        </g>
      ))}
    </svg>
  );
};

/** Subtle procedural fine paper tooth / matte grain SVG overlay (zero digital noise slop) */
const SubtlePaperGrain: React.FC<{ opacity: number; id: string }> = ({ opacity, id }) => (
  <svg
    width={FRAME_W}
    height={FRAME_H}
    style={{ position: 'absolute', inset: 0, pointerEvents: 'none', opacity }}
  >
    <filter id={id}>
      <feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="3" stitchTiles="stitch" />
      <feColorMatrix type="saturate" values="0" />
    </filter>
    <rect width={FRAME_W} height={FRAME_H} filter={`url(#${id})`} />
  </svg>
);

export const PromoScene: React.FC<{ frame: number }> = ({ frame }) => {
  const t = frame / FPS;

  // Pre-resolve static studio archetypes once
  const studios = useMemo(
    () => ({
      pure: resolveStudio(STUDIO_PURE_CANVAS),
      focus: resolveStudio(STUDIO_FOCUS_HUD),
      defaultIllus: resolveStudio(STUDIO_DEFAULT_ILLUSTRATION),
      photoshopPaper: resolveStudio(STUDIO_PHOTOSHOP_PAPER),
      mangaCockpit: resolveStudio(STUDIO_MANGA_COCKPIT),
      leftSumi: resolveStudio(STUDIO_LEFT_HANDED_SUMI),
      minimalistTablet: resolveStudio(STUDIO_MINIMALIST_TABLET),
      act4: ACT4_PERMUTATIONS.map((p) => ({ ...p, resolved: resolveStudio(p.studio) })),
    }),
    []
  );

  // ============================================================================
  // DETERMINE ACTIVE WORKSPACE LAYERS AROUND THE LOCKED MERI PORTRAIT
  // ============================================================================

  const renderWorkspaceStage = () => {
    // --------------------------------------------------------------------------
    // 0.00 – 3.50: Pure Canvas Mode underneath Act 1 parting curtain
    // --------------------------------------------------------------------------
    if (t < 3.5) {
      const telOp = rangeProgress(t, 2.55, 3.05, easeArch);
      return <StudioShell studio={studios.pure} telemetryOpacity={telOp} />;
    }

    // --------------------------------------------------------------------------
    // 3.50 – 5.20: ACT 2 #01 — Focus Mode: Atelier HUD
    // --------------------------------------------------------------------------
    if (t < 5.2) {
      const enter = rangeProgress(t, 3.5, 4.04, easeArch);
      return <StudioShell studio={studios.focus} motion={{ focusEnter: enter }} telemetryOpacity={enter} />;
    }

    // --------------------------------------------------------------------------
    // 5.20 – 7.20: ACT 2 #02 — Atelier Default Illustration (4-edge Drawer Slide)
    // --------------------------------------------------------------------------
    if (t < 7.2) {
      const hudRetract = 1 - rangeProgress(t, 5.2, 5.46, easeSnap);
      const dockSlide = rangeProgress(t, 5.26, 5.92, easeArch);
      const inv = 1 - dockSlide;
      const matteLift = rangeProgress(t, 5.2, 5.68, easeArch);
      const motion: StudioMotionOffsets = {
        topY: -inv * 72,
        bottomY: inv * 38,
        leftX: -inv * 290,
        rightX: inv * 280,
      };
      return (
        <>
          <div style={{ position: 'absolute', inset: 0, background: '#020202' }} />
          <div style={{ position: 'absolute', inset: 0, opacity: matteLift }}>
            <StudioShell studio={studios.defaultIllus} motion={motion} telemetryOpacity={dockSlide} />
          </div>
          {hudRetract > 0.005 && (
            <StudioShell
              studio={studios.focus}
              motion={{ focusEnter: hudRetract }}
              showTelemetry={false}
              hideMatte
            />
          )}
        </>
      );
    }

    // --------------------------------------------------------------------------
    // 7.20 – 9.40: ACT 2 #03 — Photoshop Studio · Warm Paper Islands (Vertical Polarity Wipe!)
    // --------------------------------------------------------------------------
    if (t < 9.4) {
      const wipe = rangeProgress(t, 7.2, 7.84, easeSnap);
      const wipeX = wipe * FRAME_W;
      return (
        <>
          {wipe < 0.999 && (
            <div style={{ position: 'absolute', inset: 0, zIndex: 10, isolation: 'isolate' }}>
              <StudioShell studio={studios.defaultIllus} />
            </div>
          )}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 20,
              isolation: 'isolate',
              clipPath: `inset(0 ${(1 - wipe) * 100}% 0 0)`,
            }}
          >
            <StudioShell studio={studios.photoshopPaper} />
          </div>
          {/* Razor-sharp 1px vertical polarity wipe blade (passes cleanly behind locked portrait) */}
          {wipe > 0.003 && wipe < 0.997 && (
            <div
              style={{
                position: 'absolute',
                left: wipeX - 0.5,
                top: 0,
                bottom: 0,
                width: 1.5,
                background: 'rgba(255, 252, 245, 0.85)',
                boxShadow: '0 0 0 0.5px rgba(20,18,16,0.35)',
                zIndex: 45,
                pointerEvents: 'none',
              }}
            />
          )}
        </>
      );
    }

    // --------------------------------------------------------------------------
    // 9.40 – 11.40: ACT 2 #04 — Manga & Value-Calibration Cockpit (Hard Architectural Snap)
    // --------------------------------------------------------------------------
    if (t < 11.4) {
      const settle = rangeProgress(t, 9.4, 9.66, easeArch);
      const inv = 1 - settle;
      return (
        <StudioShell
          studio={studios.mangaCockpit}
          motion={{
            leftX: -inv * 22,
            rightX: inv * 34,
          }}
        />
      );
    }

    // --------------------------------------------------------------------------
    // 11.40 – 13.50: ACT 2 #05 — Left-Handed Sumi Atelier + 3D Sphere (Horizontal Mirror Snap)
    // --------------------------------------------------------------------------
    if (t < 13.5) {
      const swap = rangeProgress(t, 11.4, 11.9, easeSnap);
      const inv = 1 - swap;
      const floatEnter = rangeProgress(t, 11.58, 12.12, easeArch);
      const axisFlash = swap > 0.02 && swap < 0.88 ? Math.sin(clamp((swap - 0.02) / 0.86) * Math.PI) : 0;

      return (
        <>
          <StudioShell
            studio={studios.leftSumi}
            motion={{
              leftX: inv * 120,
              rightX: -inv * 120,
              floatingOpacity: floatEnter,
              floatingY: (1 - floatEnter) * 26,
            }}
          />
          {/* Brief architectural vertical centerline mirror axis (passes behind portrait) */}
          {axisFlash > 0.01 && (
            <div
              style={{
                position: 'absolute',
                left: CANVAS_RECT.cx - 0.5,
                top: 32,
                bottom: 28,
                width: 1,
                background: `rgba(217, 162, 85, ${axisFlash * 0.72})`,
                zIndex: 44,
                pointerEvents: 'none',
              }}
            />
          )}
        </>
      );
    }

    // --------------------------------------------------------------------------
    // 13.50 – 15.50: ACT 2 #06 — Minimalist Tablet + Bottom Dock (Diagonal Curtain Wipe)
    // --------------------------------------------------------------------------
    if (t < 15.5) {
      const wipe = rangeProgress(t, 13.5, 14.08, easeSnap);
      const bottomGlide = rangeProgress(t, 13.68, 14.24, easeArch);
      // Sweeping diagonal wipe polygon from top-left to bottom-right
      const k = lerp(-0.18, 1.32, wipe);
      const xTop = clamp(k + 0.18, 0, 1) * 100;
      const xBot = clamp(k - 0.18, 0, 1) * 100;

      return (
        <>
          {wipe < 0.999 && (
            <div style={{ position: 'absolute', inset: 0, zIndex: 10, isolation: 'isolate' }}>
              <StudioShell studio={studios.leftSumi} />
            </div>
          )}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 20,
              isolation: 'isolate',
              clipPath: `polygon(0% 0%, ${xTop}% 0%, ${xBot}% 100%, 0% 100%)`,
            }}
          >
            <StudioShell
              studio={studios.minimalistTablet}
              motion={{
                bottomDockY: (1 - bottomGlide) * 136,
              }}
            />
          </div>
          {/* Crisp 1px diagonal wipe hairline */}
          {wipe > 0.005 && wipe < 0.995 && (
            <svg
              width={FRAME_W}
              height={FRAME_H}
              style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 45 }}
            >
              <line
                x1={(xTop / 100) * FRAME_W}
                y1={0}
                x2={(xBot / 100) * FRAME_W}
                y2={FRAME_H}
                stroke="rgba(10, 90, 154, 0.75)"
                strokeWidth="1.5"
              />
            </svg>
          )}
        </>
      );
    }

    // --------------------------------------------------------------------------
    // 15.50 – 18.50: ACT 3 — Live Engine Micro-Craft Beat (Appearance Studio Drawer)
    // --------------------------------------------------------------------------
    if (t < 18.5) {
      const drawerEnter = rangeProgress(t, 15.5, 15.9, easeArch);
      const leftEnter = rangeProgress(t, 15.5, 15.86, easeArch);

      // 1. Surface Warmth continuous live scrub (-45 Cool Slate -> +60 Warm Sumi)
      let warmth = -45;
      if (t < 16.75) {
        const wProg = rangeProgress(t, 15.72, 16.72, easeSineInOut);
        warmth = lerp(-45, 60, wProg);
      } else {
        // Gently settle back to refined subtle warm-neutral +14 while morphing chrome & pigments
        const wBack = rangeProgress(t, 16.75, 17.35, easeArch);
        warmth = lerp(60, 14, wBack);
      }

      // 2. Chrome & Geometry live morph (16.75 -> 17.65): FLAT -> HAIRLINE -> ISLANDS & SHARP -> MACHINED -> SOFT
      let chromeStyle: ChromeStyle = 'hairline';
      let cornerRadius: CornerRadiusPreset = 'machined';
      let panelGapPx = 1;
      let radiusMdPx = 5;
      let radiusLgPx = 8;

      if (t >= 16.72 && t < 17.04) {
        chromeStyle = 'flat';
        cornerRadius = 'sharp';
        const p = rangeProgress(t, 16.72, 16.92, easeArch);
        panelGapPx = lerp(1, 0, p);
        radiusMdPx = lerp(5, 2, p);
        radiusLgPx = lerp(8, 2, p);
      } else if (t >= 17.04 && t < 17.34) {
        chromeStyle = 'hairline';
        cornerRadius = 'machined';
        const p = rangeProgress(t, 17.04, 17.24, easeArch);
        panelGapPx = lerp(0, 1, p);
        radiusMdPx = lerp(2, 5, p);
        radiusLgPx = lerp(2, 8, p);
      } else if (t >= 17.34) {
        chromeStyle = 'islands';
        cornerRadius = 'soft';
        const p = rangeProgress(t, 17.34, 17.62, easeArch);
        panelGapPx = lerp(1, 9, p);
        radiusMdPx = lerp(5, 10, p);
        radiusLgPx = lerp(8, 13, p);
      }

      // 3. Mineral Pigment Ripple (17.62 -> 18.50)
      let activeAccent: BuiltInAccentPigmentId = 'prussian';
      if (t < 16.75) {
        activeAccent = warmth < -10 ? 'prussian' : warmth > 20 ? 'ochre' : 'neutral';
      } else if (t < 17.62) {
        activeAccent = 'prussian';
      } else {
        const pigments: BuiltInAccentPigmentId[] = ['vermilion', 'prussian', 'matcha', 'ochre', 'plum'];
        const idx = Math.min(pigments.length - 1, Math.floor((t - 17.62) / 0.175));
        activeAccent = pigments[idx];
      }

      const activeTab: 'surface' | 'chrome' = t >= 16.72 && t < 17.62 ? 'chrome' : 'surface';

      const liveSpec = buildAct3LiveStudio({
        warmth,
        chromeStyle,
        cornerRadius,
        accent: activeAccent,
        panelGapPx,
        radiusMdPx,
        radiusLgPx,
      });
      const liveStudio = resolveStudio(liveSpec);
      const act3Controls: Act3LiveControls = {
        activeTab,
        warmth,
        chromeStyle,
        cornerRadius,
        activeAccent,
      };

      // Editorial headline in clean top matte margin above locked portrait (y=58..154)
      const headlineReveal = rangeProgress(t, 16.05, 16.65, easeArch);
      const headlineOut = 1 - rangeProgress(t, 18.3, 18.5, easeSnap);
      const warmthReadout = warmth > 0 ? `+${Math.round(warmth)}` : `${Math.round(warmth)}`;
      const contrastStr = liveStudio.theme.contrast.primaryOnPanel.toFixed(1);

      return (
        <>
          <StudioShell
            studio={liveStudio}
            act3Controls={act3Controls}
            showTelemetry={false}
            motion={{
              leftX: -(1 - leftEnter) * 48,
              drawerX: (1 - drawerEnter) * 356,
            }}
          />

          {/* Clean Editorial Micro-Craft Beat in unobstructed upper gallery headroom */}
          <div
            style={{
              position: 'absolute',
              left: CANVAS_RECT.x,
              width: CANVAS_RECT.w,
              top: 56,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 8,
              opacity: headlineOut,
              pointerEvents: 'none',
              zIndex: 42,
            }}
          >
            {/* Live Engine Monospace Readout */}
            <div
              className="font-mono-ui"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                fontSize: 10.5,
                letterSpacing: '0.13em',
                textTransform: 'uppercase',
                color: liveStudio.theme.tokens['--ui-text-muted'],
                opacity: headlineReveal,
              }}
            >
              <span>
                WARMTH <strong style={{ color: liveStudio.theme.tokens['--ui-text-primary'] }}>{warmthReadout}</strong>
              </span>
              <span>·</span>
              <span>
                CHROME{' '}
                <strong style={{ color: liveStudio.theme.tokens['--ui-accent'] }}>
                  {chromeStyle.toUpperCase()}
                </strong>
              </span>
              <span>·</span>
              <span>
                WCAG <strong style={{ color: liveStudio.theme.tokens['--ui-success'] }}>{contrastStr}:1 AAA</strong>
              </span>
            </div>

            {/* Masked Baseline Display Headline */}
            <div style={{ overflow: 'hidden', paddingBottom: 4 }}>
              <div
                className="font-editorial"
                style={{
                  fontSize: 44,
                  fontWeight: 450,
                  letterSpacing: '-0.025em',
                  lineHeight: 1.08,
                  color: liveStudio.theme.tokens['--ui-text-primary'],
                  transform: `translate3d(0, ${(1 - headlineReveal) * 115}%, 0)`,
                }}
              >
                Every panel. Every seam.{' '}
                <em style={{ fontStyle: 'italic', color: liveStudio.theme.tokens['--ui-accent'] }}>Every</em> surface.
              </div>
            </div>
          </div>
        </>
      );
    }

    // --------------------------------------------------------------------------
    // 18.50 – 23.40: ACT 4 — 10 Radical Studio Permutations Cascade
    // --------------------------------------------------------------------------
    if (t < 23.4) {
      let idx = studios.act4.findIndex((b) => t >= b.startSec && t < b.endSec);
      if (idx === -1) idx = studios.act4.length - 1;
      const cur = studios.act4[idx];
      const prev = idx > 0 ? studios.act4[idx - 1] : null;
      const localT = t - cur.startSec;

      const renderCurrentBeat = () => {
        if (prev && cur.transition === 'wipe-h' && localT < 0.19) {
          const w = rangeProgress(localT, 0, 0.19, easeSnap);
          return (
            <>
              <div style={{ position: 'absolute', inset: 0, zIndex: 10, isolation: 'isolate' }}>
                <StudioShell studio={prev.resolved} />
              </div>
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  zIndex: 20,
                  isolation: 'isolate',
                  clipPath: `inset(0 ${(1 - w) * 100}% 0 0)`,
                }}
              >
                <StudioShell studio={cur.resolved} />
              </div>
              <div
                style={{
                  position: 'absolute',
                  left: w * FRAME_W - 0.75,
                  top: 0,
                  bottom: 0,
                  width: 1.5,
                  background: cur.resolved.theme.tokens['--ui-accent'],
                  zIndex: 45,
                }}
              />
            </>
          );
        }

        if (prev && cur.transition === 'wipe-diag' && localT < 0.2) {
          const w = rangeProgress(localT, 0, 0.2, easeSnap);
          const k = lerp(-0.16, 1.3, w);
          const xTop = clamp(k + 0.16, 0, 1) * 100;
          const xBot = clamp(k - 0.16, 0, 1) * 100;
          return (
            <>
              <div style={{ position: 'absolute', inset: 0, zIndex: 10, isolation: 'isolate' }}>
                <StudioShell studio={prev.resolved} />
              </div>
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  zIndex: 20,
                  isolation: 'isolate',
                  clipPath: `polygon(0% 0%, ${xTop}% 0%, ${xBot}% 100%, 0% 100%)`,
                }}
              >
                <StudioShell studio={cur.resolved} />
              </div>
            </>
          );
        }

        return (
          <div style={{ position: 'absolute', inset: 0, zIndex: 10, isolation: 'isolate' }}>
            <StudioShell studio={cur.resolved} />
          </div>
        );
      };

      const tok = cur.resolved.theme.tokens;
      const showPeakSpec = idx >= 7; // Beats 08, 09, 10 peak spec banner

      return (
        <>
          {renderCurrentBeat()}

          {/* Crisp Unobstructed Gallery-Margin Rapid Ticker (01 -> 10) aligned dead-flush beneath locked canvas */}
          <div
            className="font-mono-ui"
            style={{
              position: 'absolute',
              left: CANVAS_RECT.x,
              width: CANVAS_RECT.w,
              top: CANVAS_RECT.bottom + 10,
              zIndex: 60,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              pointerEvents: 'none',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '4px 10px',
                background: tok['--ui-bg-elevated'],
                border: `1px solid ${tok['--ui-border-strong']}`,
                borderRadius: `${cur.resolved.radiusSmPx}px`,
                boxShadow: tok['--ui-shadow-floating'],
                fontSize: 10.5,
                letterSpacing: '0.1em',
              }}
            >
              <span style={{ color: tok['--ui-accent'], fontWeight: 700, fontSize: 12.5 }}>{cur.num}</span>
              <span style={{ color: tok['--ui-text-muted'] }}>/ 10</span>
              <span style={{ width: 1, height: 11, background: tok['--ui-border-default'] }} />
              <span style={{ color: tok['--ui-text-primary'], fontWeight: 600, textTransform: 'uppercase' }}>
                {cur.studio.name}
              </span>
            </div>

            {showPeakSpec && (
              <div
                style={{
                  padding: '4px 10px',
                  background: tok['--ui-bg-elevated'],
                  border: `1px solid ${tok['--ui-accent-border']}`,
                  borderRadius: `${cur.resolved.radiusSmPx}px`,
                  boxShadow: tok['--ui-shadow-floating'],
                  fontSize: 10,
                  letterSpacing: '0.1em',
                  color: tok['--ui-text-primary'],
                  fontWeight: 600,
                }}
              >
                CUSTOM THEMES · SAVED WORKSPACES ·{' '}
                <span style={{ color: tok['--ui-accent'] }}>.INKTHEME / .INKWORKSPACE</span>
              </div>
            )}
          </div>
        </>
      );
    }

    // --------------------------------------------------------------------------
    // 23.40 – 24.50: SUDDEN SILENCE (All panels snap outward off 4 edges simultaneously!)
    // --------------------------------------------------------------------------
    const eject = rangeProgress(t, 23.4, 23.56, easeSnap);
    const lastStudio = studios.act4[studios.act4.length - 1].resolved;
    return (
      <>
        <div style={{ position: 'absolute', inset: 0, background: '#020202' }} />
        {eject < 0.995 && (
          <div style={{ position: 'absolute', inset: 0, opacity: 1 - eject }}>
            <StudioShell
              studio={lastStudio}
              showTelemetry={false}
              hideMatte
              motion={{
                topY: -eject * 130,
                bottomY: eject * 110,
                leftX: -eject * 320,
                rightX: eject * 480,
              }}
            />
          </div>
        )}
      </>
    );
  };

  // ============================================================================
  // ACT 1 — COLD OPEN PARTING CURTAIN (0.00 – 2.75)
  // ============================================================================
  const renderAct1ColdOpen = () => {
    if (t >= 2.75) return null;

    const kickerWipe = rangeProgress(t, 0.12, 0.56, easeArch);
    const titleRise = rangeProgress(t, 0.22, 1.05, easeArch);
    const lineDraw = rangeProgress(t, 1.72, 2.02, easeSnap);
    const part = rangeProgress(t, 2.02, 2.68, easeSnap);
    const halfShift = part * (FRAME_H / 2 + 8);
    const metaFade = 1 - rangeProgress(t, 1.95, 2.25, easeSnap);

    const renderHeadline = () => (
      <div
        className="font-editorial"
        style={{
          fontSize: 84,
          fontWeight: 450,
          letterSpacing: '-0.028em',
          lineHeight: 1.05,
          color: '#f2ece2',
          whiteSpace: 'nowrap',
          transform: `translate3d(0, ${(1 - titleRise) * 115}%, 0)`,
        }}
      >
        One canvas. <em style={{ fontStyle: 'italic', color: '#e1ba7b' }}>Every</em> studio.
      </div>
    );

    return (
      <div style={{ position: 'absolute', inset: 0, zIndex: 80, pointerEvents: 'none' }}>
        {/* Upper Half Curtain */}
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: FRAME_W,
            height: FRAME_H / 2,
            background: '#11100f',
            overflow: 'hidden',
            transform: `translate3d(0, ${-halfShift}px, 0)`,
            borderBottom: lineDraw > 0.01 ? '1px solid rgba(242,236,226,0.22)' : 'none',
          }}
        >
          <SubtlePaperGrain opacity={0.032} id="grain-act1-top" />
          <RegistrationMarks color="rgba(242, 236, 226, 0.24)" opacity={metaFade} />

          {/* Top-Left Monospace Kicker */}
          <div
            className="font-mono-ui"
            style={{
              position: 'absolute',
              left: 68,
              top: 46,
              fontSize: 11.5,
              letterSpacing: '0.18em',
              textTransform: 'uppercase',
              color: '#9c9388',
              clipPath: `inset(0 ${(1 - kickerWipe) * 100}% 0 0)`,
              opacity: metaFade,
            }}
          >
            INK STUDIO · APPEARANCE &amp; WORKSPACES
          </div>

          {/* Top-Right Monospace Edition Tag */}
          <div
            className="font-mono-ui"
            style={{
              position: 'absolute',
              right: 68,
              top: 46,
              fontSize: 11,
              letterSpacing: '0.16em',
              color: '#6b645c',
              opacity: kickerWipe * metaFade,
            }}
          >
            OKLCH ENGINE · CUSTOM WORKSPACES
          </div>

          {/* Upper Half of Masked Center Headline (mathematically aligned at y=540 seam) */}
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: FRAME_W,
              height: FRAME_H,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div style={{ overflow: 'hidden', padding: '10px 0' }}>{renderHeadline()}</div>
          </div>
        </div>

        {/* Lower Half Curtain */}
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: FRAME_H / 2,
            width: FRAME_W,
            height: FRAME_H / 2,
            background: '#11100f',
            overflow: 'hidden',
            transform: `translate3d(0, ${halfShift}px, 0)`,
            borderTop: lineDraw > 0.01 ? '1px solid rgba(242,236,226,0.22)' : 'none',
          }}
        >
          <SubtlePaperGrain opacity={0.032} id="grain-act1-bot" />
          <div style={{ position: 'absolute', top: -FRAME_H / 2, left: 0, width: FRAME_W, height: FRAME_H }}>
            <RegistrationMarks color="rgba(242, 236, 226, 0.24)" opacity={metaFade} />
          </div>

          {/* Lower Half of Masked Center Headline (mathematically aligned at y=540 seam) */}
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: -FRAME_H / 2,
              width: FRAME_W,
              height: FRAME_H,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div style={{ overflow: 'hidden', padding: '10px 0' }}>{renderHeadline()}</div>
          </div>

          {/* Bottom-Left Subtle Index */}
          <div
            className="font-mono-ui"
            style={{
              position: 'absolute',
              left: 68,
              bottom: 46,
              fontSize: 10.5,
              letterSpacing: '0.16em',
              color: '#6b645c',
              opacity: kickerWipe * metaFade,
            }}
          >
            01 — LOCKED CANVAS STUDY · 3800×2800PX
          </div>
        </div>

        {/* Horizontal Parting Hairline drawn cleanly across center before split */}
        {part < 0.04 && lineDraw > 0.005 && (
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: FRAME_H / 2 - 0.5,
              width: FRAME_W * lineDraw,
              height: 1,
              background: 'rgba(225, 186, 123, 0.55)',
              transform: 'translateX(-50%)',
            }}
          />
        )}
      </div>
    );
  };

  // ============================================================================
  // ACT 5 — MINIMALIST ATELIER END CARD (23.80 – 28.00)
  // ============================================================================
  const renderAct5EndCard = () => {
    if (t < 23.8) return null;

    const curtainWipe = rangeProgress(t, 23.8, 24.48, easeSnap);
    const logoEnter = rangeProgress(t, 24.3, 24.9, easeArch);
    const wordmarkEnter = rangeProgress(t, 24.52, 25.1, easeArch);
    const ruleDraw = rangeProgress(t, 24.84, 25.26, easeArch);
    const line1Enter = rangeProgress(t, 24.96, 25.44, easeArch);
    const line2Enter = rangeProgress(t, 25.12, 25.56, easeArch);
    const finalFadeOut = rangeProgress(t, 27.55, 28.0, easeSineInOut);

    return (
      <div style={{ position: 'absolute', inset: 0, zIndex: 90, pointerEvents: 'none' }}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: '#ede6d9',
            clipPath: `inset(0 ${(1 - curtainWipe) * 100}% 0 0)`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {/* Ultra-subtle physical cotton rag paper tooth */}
          <SubtlePaperGrain opacity={0.042} id="grain-act5-paper" />
          <RegistrationMarks color="rgba(20, 18, 16, 0.22)" opacity={curtainWipe} />

          {/* Subtle Architectural Corner Metadata */}
          <div
            className="font-mono-ui"
            style={{
              position: 'absolute',
              left: 68,
              top: 46,
              fontSize: 10.5,
              letterSpacing: '0.16em',
              color: 'rgba(20, 18, 16, 0.45)',
              opacity: line2Enter,
            }}
          >
            INK STUDIO · DESKTOP DIGITAL PAINTING
          </div>
          <div
            className="font-mono-ui"
            style={{
              position: 'absolute',
              right: 68,
              top: 46,
              fontSize: 10.5,
              letterSpacing: '0.16em',
              color: 'rgba(20, 18, 16, 0.45)',
              opacity: line2Enter,
            }}
          >
            THEMES &amp; WORKSPACES UPDATE
          </div>

          {/* Centered Timeless Editorial Lockup */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 0,
              marginTop: -8,
            }}
          >
            {/* 1. Real Ink Studio Logo — printed directly onto cotton rag paper (zero box, zero glow) */}
            <div
              style={{
                width: 130,
                height: 130,
                marginBottom: 20,
                opacity: logoEnter,
                transform: `scale(${lerp(0.96, 1.0, logoEnter)})`,
                mixBlendMode: 'multiply',
              }}
            >
              <img
                src={APP_ICON_URL}
                alt="Ink Studio"
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                  display: 'block',
                }}
              />
            </div>

            {/* 2. Wordmark: Ink Studio */}
            <div style={{ overflow: 'hidden', paddingBottom: 6 }}>
              <div
                className="font-editorial"
                style={{
                  fontSize: 66,
                  fontWeight: 500,
                  letterSpacing: '-0.025em',
                  lineHeight: 1.04,
                  color: '#141210',
                  transform: `translate3d(0, ${(1 - wordmarkEnter) * 112}%, 0)`,
                }}
              >
                Ink Studio
              </div>
            </div>

            {/* 3. 1px Thin Divider Rule drawing outward from center */}
            <div
              style={{
                width: 76,
                height: 1,
                background: 'rgba(20, 18, 16, 0.30)',
                marginTop: 22,
                marginBottom: 22,
                transform: `scaleX(${ruleDraw})`,
                transformOrigin: 'center',
              }}
            />

            {/* 4. Closing Copy */}
            <div style={{ overflow: 'hidden', paddingBottom: 3 }}>
              <div
                className="font-sans-ui"
                style={{
                  fontSize: 22,
                  fontWeight: 500,
                  letterSpacing: '-0.01em',
                  color: '#2c2824',
                  transform: `translate3d(0, ${(1 - line1Enter) * 115}%, 0)`,
                }}
              >
                New Themes &amp; Custom Workspaces — Out Now.
              </div>
            </div>

            <div
              className="font-mono-ui"
              style={{
                marginTop: 12,
                fontSize: 13.5,
                letterSpacing: '0.07em',
                color: '#635c53',
                opacity: line2Enter,
                transform: `translate3d(0, ${(1 - line2Enter) * 8}px, 0)`,
              }}
            >
              Free &amp; open source · praisesora.github.io/inkstudio
            </div>
          </div>
        </div>

        {/* Crisp Lead Hairline on Weighted Horizontal Curtain Wipe */}
        {curtainWipe > 0.003 && curtainWipe < 0.997 && (
          <div
            style={{
              position: 'absolute',
              left: curtainWipe * FRAME_W - 0.5,
              top: 0,
              bottom: 0,
              width: 1.5,
              background: 'rgba(20, 18, 16, 0.55)',
            }}
          />
        )}

        {/* Restrained Final Fade Out (27.55 -> 28.00) */}
        {finalFadeOut > 0.001 && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: '#11100f',
              opacity: finalFadeOut,
            }}
          />
        )}
      </div>
    );
  };

  return (
    <div
      style={{
        position: 'relative',
        width: FRAME_W,
        height: FRAME_H,
        overflow: 'hidden',
        background: '#020202',
      }}
    >
      {/* Dynamic Ink Studio Workspaces surrounding the locked center artwork */}
      {renderWorkspaceStage()}

      {/* ====================================================================== */}
      {/* THE SACRED PIXEL-LOCKED CENTER ARTWORK — NEVER MOVES, NEVER TINTS!     */}
      {/* Exact coordinates: (478, 185, 964, 710) centered at (960, 540).        */}
      {/* ====================================================================== */}
      <div
        style={{
          position: 'absolute',
          left: CANVAS_RECT.x,
          top: CANVAS_RECT.y,
          width: CANVAS_RECT.w,
          height: CANVAS_RECT.h,
          zIndex: 50,
          pointerEvents: 'none',
          background: '#020202',
        }}
      >
        <img
          src={MERI_ART_URL}
          alt="Locked Portrait Canvas"
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            objectFit: 'fill',
          }}
        />
      </div>

      {/* Act 1 Cold Open Curtain */}
      {renderAct1ColdOpen()}

      {/* Act 5 Minimalist Atelier End Card */}
      {renderAct5EndCard()}
    </div>
  );
};
