import React from 'react';
import {
  BuiltInAccentPigmentId,
  ChromeStyle,
  CornerRadiusPreset,
} from '@ink/types/appearance';
import { CANVAS_RECT } from '../math';
import { ResolvedStudio } from '../studioConfigs';
import {
  BrushSizePanel,
  CollapsedEdgeRail,
  DocumentTabBar,
  FloatingVerticalBrushPill,
  MenuAndCommandBar,
  PanelChrome,
  StatusBar,
  SubToolPanel,
  ToolOptionsBar,
  ToolPropertyPanel,
  ToolStrip,
} from './CorePanels';
import {
  AppearanceStudioDrawerPanel,
  BottomDockStrip,
  ColorSlidersPanel,
  ColorWheelPanel,
  FloatingColorWindow,
  FloatingQuickFavoritesWindow,
  FloatingSphereWindow,
  FloatingSubViewWindow,
  FocusHudOverlay,
  HistoryPanel,
  LayersPanel,
  NavigatorPanel,
  QuickAccessPanel,
} from './AtelierPanels';

export interface StudioMotionOffsets {
  topY?: number;
  bottomY?: number;
  leftX?: number;
  rightX?: number;
  bottomDockY?: number;
  floatingOpacity?: number;
  floatingY?: number;
  focusEnter?: number;
  drawerX?: number;
}

export interface Act3LiveControls {
  activeTab: 'surface' | 'chrome';
  warmth: number;
  chromeStyle: ChromeStyle;
  cornerRadius: CornerRadiusPreset;
  activeAccent: BuiltInAccentPigmentId;
}

export const StudioShell: React.FC<{
  studio: ResolvedStudio;
  motion?: StudioMotionOffsets;
  act3Controls?: Act3LiveControls;
  showTelemetry?: boolean;
  telemetryOpacity?: number;
  hideMatte?: boolean;
}> = ({
  studio,
  motion = {},
  act3Controls,
  showTelemetry = true,
  telemetryOpacity = 1,
  hideMatte = false,
}) => {
  const t = studio.theme.tokens;
  const spec = studio.spec;
  const gap = studio.panelGapPx;
  const isIslands = spec.appearance.chromeStyle === 'islands';
  const outerPad = isIslands ? gap : 0;

  const topY = motion.topY ?? 0;
  const bottomY = motion.bottomY ?? 0;
  const leftX = motion.leftX ?? 0;
  const rightX = motion.rightX ?? 0;
  const bottomDockY = motion.bottomDockY ?? 0;
  const floatOp = motion.floatingOpacity ?? 1;
  const floatY = motion.floatingY ?? 0;
  const focusEnter = motion.focusEnter ?? 1;
  const drawerX = motion.drawerX ?? 0;

  const renderLeftAndRightDocks = () => {
    switch (spec.layout) {
      case 'pure-canvas':
      case 'focus-hud':
        return { left: null, right: null };

      case 'default-illustration':
        return {
          left: (
            <div style={{ display: 'flex', gap, height: '100%' }}>
              <ToolStrip studio={studio} width={46} />
              <div style={{ width: 206, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
                <SubToolPanel studio={studio} flex={1.08} />
                <ToolPropertyPanel studio={studio} flex={1.25} />
                <BrushSizePanel studio={studio} flex={0.85} />
              </div>
            </div>
          ),
          right: (
            <div style={{ width: 244, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
              <NavigatorPanel studio={studio} flex={0.85} />
              <ColorWheelPanel studio={studio} flex={0.95} />
              <LayersPanel studio={studio} flex={1.15} />
            </div>
          ),
        };

      case 'photoshop-islands':
        return {
          left: (
            <div style={{ display: 'flex', gap, height: '100%' }}>
              <ToolStrip studio={studio} width={48} />
            </div>
          ),
          right: (
            <div style={{ display: 'flex', gap, height: '100%' }}>
              <CollapsedEdgeRail studio={studio} side="right" />
              <div style={{ width: 254, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
                <ColorWheelPanel studio={studio} flex={0.96} />
                <SubToolPanel
                  studio={studio}
                  flex={0.92}
                  tabsOverride={[
                    { label: 'Sub', active: true },
                    { label: 'Prop', active: false },
                    { label: 'Size', active: false },
                  ]}
                />
                <LayersPanel studio={studio} flex={1.12} />
              </div>
            </div>
          ),
        };

      case 'manga-cockpit':
      case 'printmaker-cockpit':
        return {
          left: (
            <div style={{ display: 'flex', gap, height: '100%' }}>
              <ToolStrip studio={studio} width={42} />
              <div style={{ width: 194, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
                <SubToolPanel studio={studio} flex={1.05} />
                <ToolPropertyPanel studio={studio} flex={0.98} />
                <BrushSizePanel studio={studio} flex={0.95} />
              </div>
            </div>
          ),
          right: (
            <div style={{ display: 'flex', gap, height: '100%' }}>
              {/* Inner Right Column: Quick Access Matrix + Color Sliders */}
              <div style={{ width: 170, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
                <QuickAccessPanel studio={studio} flex={1.1} />
                <ColorSlidersPanel studio={studio} flex={0.9} />
              </div>
              {/* Outer Right Column: Split CLR|B/W Navigator + Layers + History */}
              <div style={{ width: 234, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
                <NavigatorPanel studio={studio} flex={0.82} />
                <LayersPanel studio={studio} flex={1.15} />
                <HistoryPanel studio={studio} flex={0.5} />
              </div>
            </div>
          ),
        };

      case 'left-handed-sumi':
        return {
          // MIRRORED: Nav + Color + Layers on the LEFT
          left: (
            <div style={{ width: 234, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
              <NavigatorPanel studio={studio} flex={0.85} />
              <ColorWheelPanel studio={studio} flex={0.95} />
              <LayersPanel studio={studio} flex={1.15} />
            </div>
          ),
          // MIRRORED: SubTool/Prop/Size + Tool Rail on the RIGHT
          right: (
            <div style={{ display: 'flex', gap, height: '100%' }}>
              <div style={{ width: 204, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
                <SubToolPanel studio={studio} flex={1.05} />
                <ToolPropertyPanel studio={studio} flex={1.22} />
                <BrushSizePanel studio={studio} flex={0.85} />
              </div>
              <ToolStrip studio={studio} width={46} />
            </div>
          ),
        };

      case 'mirrored-drafting':
        return {
          // MIRRORED 18% Warm Mid-Grey Value Drafting Studio
          left: (
            <div style={{ display: 'flex', gap, height: '100%' }}>
              <div style={{ width: 236, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
                <NavigatorPanel studio={studio} flex={0.92} />
                <ColorSlidersPanel studio={studio} flex={0.85} />
                <LayersPanel studio={studio} flex={1.12} />
              </div>
            </div>
          ),
          right: (
            <div style={{ display: 'flex', gap, height: '100%' }}>
              <div style={{ width: 204, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
                <SubToolPanel studio={studio} flex={1.1} />
                <ToolPropertyPanel studio={studio} flex={1.0} />
                <HistoryPanel studio={studio} flex={0.55} />
              </div>
              <ToolStrip studio={studio} width={44} />
            </div>
          ),
        };

      case 'minimalist-tablet':
        return {
          left: <CollapsedEdgeRail studio={studio} side="left" />,
          right: <CollapsedEdgeRail studio={studio} side="right" />,
        };

      case 'bottom-flat-celadon':
        return {
          left: (
            <div style={{ display: 'flex', gap, height: '100%' }}>
              <ToolStrip studio={studio} width={44} />
              <div style={{ width: 192, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
                <SubToolPanel studio={studio} flex={1.0} />
                <BrushSizePanel studio={studio} flex={0.9} />
              </div>
            </div>
          ),
          right: (
            <div style={{ width: 248, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
              <LayersPanel studio={studio} flex={1.35} />
              <ColorSlidersPanel studio={studio} flex={0.7} />
            </div>
          ),
        };

      case 'detached-floating':
        return {
          left: <CollapsedEdgeRail studio={studio} side="left" />,
          right: <CollapsedEdgeRail studio={studio} side="right" />,
        };

      case 'appearance-studio':
        return {
          left: (
            <div style={{ display: 'flex', gap, height: '100%' }}>
              <ToolStrip studio={studio} width={46} />
              <div style={{ width: 206, display: 'flex', flexDirection: 'column', gap, height: '100%' }}>
                <SubToolPanel studio={studio} flex={1.05} />
                <ToolPropertyPanel studio={studio} flex={1.22} />
                <BrushSizePanel studio={studio} flex={0.85} />
              </div>
            </div>
          ),
          right: act3Controls ? (
            <div style={{ transform: `translate3d(${drawerX}px, 0, 0)`, height: '100%' }}>
              <AppearanceStudioDrawerPanel
                studio={studio}
                activeTab={act3Controls.activeTab}
                warmth={act3Controls.warmth}
                chromeStyle={act3Controls.chromeStyle}
                cornerRadius={act3Controls.cornerRadius}
                activeAccent={act3Controls.activeAccent}
              />
            </div>
          ) : null,
        };
    }
  };

  const docks = renderLeftAndRightDocks();

  // Subtle architectural matte telemetry ink
  const telemetryInk = studio.isDark ? 'rgba(242, 236, 226, 0.52)' : 'rgba(24, 22, 20, 0.56)';
  const telemetryStrong = studio.isDark ? 'rgba(242, 236, 226, 0.86)' : 'rgba(20, 18, 16, 0.86)';

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        width: 1920,
        height: 1080,
        background: hideMatte ? 'transparent' : t['--ui-canvas-matte'],
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Physical Artboard Shadow & Hairline Frame strictly aligned behind locked meri_ink.png */}
      {!spec.seamlessVoid && (
        <div
          style={{
            position: 'absolute',
            left: CANVAS_RECT.x,
            top: CANVAS_RECT.y,
            width: CANVAS_RECT.w,
            height: CANVAS_RECT.h,
            boxShadow: studio.isDark
              ? '0 14px 44px rgba(0,0,0,0.58), 0 0 0 1px rgba(255,255,255,0.06)'
              : '0 18px 48px rgba(18,16,14,0.28), 0 2px 8px rgba(18,16,14,0.16), 0 0 0 1px rgba(0,0,0,0.16)',
            pointerEvents: 'none',
            zIndex: 1,
          }}
        />
      )}

      {/* Subtle Architectural Gallery Telemetry Line in open margin above the locked portrait */}
      {showTelemetry && spec.layout !== 'appearance-studio' && (
        <div
          className="font-mono-ui"
          style={{
            position: 'absolute',
            left: CANVAS_RECT.x,
            width: CANVAS_RECT.w,
            top: 156,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 10.5,
            letterSpacing: '0.11em',
            textTransform: 'uppercase',
            color: telemetryInk,
            opacity: telemetryOpacity,
            pointerEvents: 'none',
            zIndex: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ color: t['--ui-accent'], fontWeight: 700 }}>{spec.indexTag}</span>
            <span style={{ color: telemetryStrong, fontWeight: 600 }}>{spec.name}</span>
          </div>
          <span style={{ fontSize: 9.5, letterSpacing: '0.12em' }}>{spec.metaTag}</span>
        </div>
      )}

      {/* TOP CHROME STACK */}
      {(spec.showTopMenuBar || spec.showToolOptionsBar || spec.showDocTabBar) && (
        <div
          style={{
            position: 'relative',
            zIndex: 20,
            transform: `translate3d(0, ${topY}px, 0)`,
            flexShrink: 0,
          }}
        >
          {spec.showTopMenuBar && (
            <MenuAndCommandBar
              studio={studio}
              highlightAppearanceBtn={spec.layout === 'appearance-studio'}
            />
          )}
          {spec.showToolOptionsBar && <ToolOptionsBar studio={studio} />}
          {spec.showDocTabBar && <DocumentTabBar studio={studio} />}
        </div>
      )}

      {/* MIDDLE WORKSPACE BODY (Left Docks + Open Center Canvas Zone + Right Docks) */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          padding: outerPad,
          gap,
          position: 'relative',
          zIndex: 15,
        }}
      >
        {/* LEFT DOCK COLUMN(S) */}
        {docks.left && (
          <div
            style={{
              height: '100%',
              flexShrink: 0,
              transform: `translate3d(${leftX}px, 0, 0)`,
            }}
          >
            {docks.left}
          </div>
        )}

        {/* CENTER OPEN CANVAS ZONE + OPTIONAL BOTTOM DOCK */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
          }}
        >
          {spec.showBottomDock && (
            <div
              style={{
                transform: `translate3d(0, ${bottomDockY}px, 0)`,
              }}
            >
              <BottomDockStrip studio={studio} height={106} />
            </div>
          )}
        </div>

        {/* RIGHT DOCK COLUMN(S) */}
        {docks.right && (
          <div
            style={{
              height: '100%',
              flexShrink: 0,
              transform: `translate3d(${rightX}px, 0, 0)`,
            }}
          >
            {docks.right}
          </div>
        )}
      </div>

      {/* SIGNATURE FLOATING EDGE PILL (Default Illustration & Photoshop Islands) */}
      {(spec.layout === 'default-illustration' || spec.layout === 'photoshop-islands') && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            transform: `translate3d(${leftX}px, 0, 0)`,
            zIndex: 18,
          }}
        >
          <FloatingVerticalBrushPill
            studio={studio}
            left={spec.layout === 'photoshop-islands' ? 70 : 270}
          />
        </div>
      )}

      {/* FLOATING UNPINNED WINDOWS (3D Sphere, Quick Favorites, SubView, Color) */}
      {(spec.showFloatingSphere || spec.showFloatingFavorites || spec.showFloatingSubView || spec.showFloatingColorCard) &&
        spec.layout !== 'focus-hud' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              opacity: floatOp,
              transform: `translate3d(0, ${floatY}px, 0)`,
              zIndex: 24,
            }}
          >
            {spec.showFloatingSphere && <FloatingSphereWindow studio={studio} left={252} top={216} />}
            {spec.showFloatingFavorites && <FloatingQuickFavoritesWindow studio={studio} right={268} top={262} />}
            {spec.showFloatingSubView && <FloatingSubViewWindow studio={studio} />}
            {spec.showFloatingColorCard && <FloatingColorWindow studio={studio} />}
          </div>
        )}

      {/* FOCUS MODE FLOATING MICRO-HUDS */}
      {spec.layout === 'focus-hud' && <FocusHudOverlay studio={studio} enterProgress={focusEnter} />}

      {/* BOTTOM STATUS BAR */}
      {spec.showStatusBar && (
        <div
          style={{
            position: 'relative',
            zIndex: 20,
            transform: `translate3d(0, ${bottomY}px, 0)`,
            flexShrink: 0,
          }}
        >
          <StatusBar studio={studio} />
        </div>
      )}
    </div>
  );
};
