import React from 'react';
import {
  Blend,
  Box,
  ChevronDown,
  ChevronRight,
  Columns2,
  Contrast,
  Droplet,
  Eraser,
  FlipHorizontal,
  FlipVertical,
  FolderPlus,
  Grid3x3,
  Hand,
  History,
  Lasso,
  Layers,
  Maximize2,
  MessageSquare,
  Minus,
  Move,
  PaintBucket,
  Paintbrush,
  Palette,
  PenTool,
  Pipette,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Settings,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquareDashed,
  Star,
  Trash2,
  Type,
  Undo2,
  Users,
  X,
  ZoomIn,
} from 'lucide-react';
import { ResolvedStudio } from '../studioConfigs';

export const PanelChrome: React.FC<{
  studio: ResolvedStudio;
  title?: string;
  tabs?: Array<{ label: string; active?: boolean; icon?: React.ReactNode }>;
  rightSlot?: React.ReactNode;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ studio, title, tabs, rightSlot, style, children }) => {
  const t = studio.theme.tokens;
  const chrome = studio.spec.appearance.chromeStyle;
  const isIslands = chrome === 'islands';
  const isFlat = chrome === 'flat';

  return (
    <div
      style={{
        background: t['--ui-bg-panel'],
        border: isFlat
          ? `1px solid ${t['--ui-border-subtle']}`
          : `1px solid ${t['--ui-border-default']}`,
        borderRadius: isIslands ? `${studio.radiusLgPx}px` : `${studio.radiusSmPx}px`,
        boxShadow: isIslands
          ? studio.isDark
            ? '0 4px 16px rgba(0,0,0,0.34)'
            : '0 3px 12px rgba(20,18,16,0.08)'
          : 'none',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        minHeight: 0,
        minWidth: 0,
        fontFamily: studio.fontSans,
        color: t['--ui-text-primary'],
        ...style,
      }}
    >
      {(title || tabs) && (
        <div
          style={{
            height: studio.spec.appearance.density === 'compact' ? 24 : 27,
            padding: '0 8px',
            background: t['--ui-bg-header'],
            borderBottom: `1px solid ${t['--ui-border-subtle']}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            flexShrink: 0,
          }}
        >
          {tabs ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              {tabs.map((tab, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 10.5,
                    fontWeight: tab.active ? 600 : 500,
                    color: tab.active ? t['--ui-text-primary'] : t['--ui-text-muted'],
                    height: '100%',
                    borderBottom: tab.active ? `2px solid ${t['--ui-accent']}` : '2px solid transparent',
                    paddingTop: 2,
                    paddingBottom: 1,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </div>
              ))}
            </div>
          ) : (
            <div
              style={{
                fontSize: 10.5,
                fontWeight: 600,
                color: t['--ui-text-secondary'],
                letterSpacing: '0.01em',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {title}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, color: t['--ui-icon-muted'] }}>
            {rightSlot}
            <span style={{ fontSize: 11, letterSpacing: 1, opacity: 0.65 }}>···</span>
          </div>
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {children}
      </div>
    </div>
  );
};

/** Authentic organic SVG brushstroke previews matching Ink Studio's brush engine */
export const BrushStrokeSvg: React.FC<{
  variant: number;
  color: string;
  width?: number;
  height?: number;
}> = ({ variant, color, width = 54, height = 16 }) => {
  const paths = [
    // Loaded Impasto Oil (bold tapered painterly ribbon)
    'M2 10.6 C11 1.6, 23 1.4, 34 7.8 C41.5 12.2, 47.5 11.4, 52 6.0 C48.8 14.4, 40.2 15.2, 31.8 11.4 C22.5 7.2, 13.5 7.6, 4.2 13.4 Z',
    // Alla-Prima Oil Flat (broad expressive oil dab)
    'M2 9.4 C13.5 1.2, 26.5 2.0, 36.5 8.6 C43.5 13.4, 48.8 11.2, 52.5 6.8 C49.5 14.8, 41.2 15.4, 33.5 12.2 C24.5 8.0, 14 8.6, 3.8 13.0 Z',
    // Dry Bristle Rake (expressive textured taper)
    'M2.5 11.2 C12.5 2.6, 25.5 2.4, 35 8.8 C42 13.6, 48.2 11.8, 52.2 7.2 C48.5 14.2, 40.8 14.8, 33 11.4 C24.5 7.4, 13.5 8.0, 4 13.0 Z',
    // Concept Matte
    'M3 10.0 C14.5 2.2, 25 3.0, 35.5 8.6 C43 12.8, 48.2 11.2, 52 7.4 C48 13.8, 41 14.4, 33 11.2 C24 7.6, 14.2 8.2, 4.5 12.2 Z',
    // G-Pen Crisp Comic Ink
    'M2 11.0 C12.5 3.0, 24.5 2.8, 35 9.2 C42 13.6, 47.8 11.4, 52 7.0 C48 13.6, 40.8 14.2, 33.2 11.0 C24 6.8, 13.2 7.0, 3.5 12.4 Z',
    // Silky Portrait
    'M2.5 10.4 C13.5 3.4, 24.8 3.2, 35.5 9.0 C43 13.0, 48.5 11.5, 51.8 7.8 C48.5 13.4, 41.2 14.0, 33.5 11.2 C24.2 7.6, 13.8 8.0, 4 12.2 Z',
  ];
  const d = paths[variant % paths.length];
  return (
    <svg width={width} height={height} viewBox="0 0 54 16" fill="none" style={{ flexShrink: 0 }}>
      <path d={d} fill={color} opacity={variant === 2 ? 0.88 : 0.96} />
      {variant === 2 && (
        <path
          d="M8 8.2 C18 3.8, 28 4.8, 40 10.6"
          stroke={color}
          strokeWidth="1.05"
          strokeDasharray="3 2"
          opacity={0.62}
        />
      )}
    </svg>
  );
};

export const ScrubOrTrackSlider: React.FC<{
  studio: ResolvedStudio;
  label: string;
  valueText: string;
  percent: number;
  checker?: boolean;
  compact?: boolean;
}> = ({ studio, label, valueText, percent, checker, compact }) => {
  const t = studio.theme.tokens;
  const isTrack = studio.spec.appearance.sliderStyle === 'track';
  const h = compact ? 20 : 23;

  if (isTrack) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: 10,
            color: t['--ui-text-secondary'],
          }}
        >
          <span>{label}</span>
          <span className="font-mono-ui" style={{ color: t['--ui-text-primary'], fontWeight: 500 }}>
            {valueText}
          </span>
        </div>
        <div
          style={{
            position: 'relative',
            height: 12,
            display: 'flex',
            alignItems: 'center',
          }}
        >
          <div
            style={{
              width: '100%',
              height: 3,
              background: t['--ui-bg-input'],
              border: `1px solid ${t['--ui-border-subtle']}`,
              borderRadius: studio.radiusSmPx,
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${percent}%`,
                height: '100%',
                background: t['--ui-accent'],
              }}
            />
          </div>
          <div
            style={{
              position: 'absolute',
              left: `calc(${percent}% - 5px)`,
              width: 10,
              height: 10,
              borderRadius: studio.spec.appearance.cornerRadius === 'sharp' ? 1 : 99,
              background: t['--ui-text-primary'],
              border: `2px solid ${t['--ui-accent']}`,
              boxShadow: '0 1px 3px rgba(0,0,0,0.35)',
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={checker ? (studio.isDark ? 'checker-bg-dark' : 'checker-bg-light') : undefined}
      style={{
        position: 'relative',
        height: h,
        backgroundColor: t['--ui-bg-input'],
        border: `1px solid ${t['--ui-border-default']}`,
        borderRadius: `${studio.radiusSmPx}px`,
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 7px',
        fontSize: 10.5,
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: `${percent}%`,
          background: t['--ui-accent-subtle'],
          borderRight: percent < 94 ? `2px solid ${t['--ui-accent']}` : 'none',
        }}
      />
      <span style={{ position: 'relative', zIndex: 2, color: t['--ui-text-secondary'], fontWeight: 500 }}>
        {label}
      </span>
      <span
        className="font-mono-ui"
        style={{ position: 'relative', zIndex: 2, color: t['--ui-text-primary'], fontWeight: 600, fontSize: 10 }}
      >
        {valueText}
      </span>
    </div>
  );
};

export const MenuAndCommandBar: React.FC<{
  studio: ResolvedStudio;
  highlightAppearanceBtn?: boolean;
}> = ({ studio, highlightAppearanceBtn }) => {
  const t = studio.theme.tokens;
  const sw = studio.spec.appearance.iconStrokeWidth;
  const menus = ['File', 'Edit', 'Select', 'Layer', 'Filter', 'Ruler', 'View', 'Manga', 'Animation', 'Window', 'Help'];

  return (
    <header
      style={{
        height: 32,
        background: t['--ui-bg-header'],
        borderBottom: `1px solid ${t['--ui-border-subtle']}`,
        padding: '0 10px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        fontFamily: studio.fontSans,
        fontSize: 11,
        color: t['--ui-text-secondary'],
        flexShrink: 0,
      }}
    >
      {/* Left: Home | Workspace | Menus */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            background: t['--ui-bg-input'],
            border: `1px solid ${t['--ui-border-subtle']}`,
            borderRadius: `${studio.radiusSmPx}px`,
            padding: 2,
          }}
        >
          <span style={{ padding: '1px 7px', fontSize: 10.5, color: t['--ui-text-muted'] }}>Home</span>
          <span
            style={{
              padding: '1px 8px',
              fontSize: 10.5,
              fontWeight: 600,
              background: t['--ui-bg-control-active'],
              color: t['--ui-text-primary'],
              borderRadius: `${Math.max(1, studio.radiusSmPx - 1)}px`,
            }}
          >
            Workspace
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
          {menus.map((m) => (
            <span key={m} style={{ color: t['--ui-text-secondary'], fontSize: 11 }}>
              {m}
            </span>
          ))}
        </div>
      </div>

      {/* Center: Command Icons + Workspace Selector */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 7,
            padding: '3px 8px',
            background: t['--ui-bg-input'],
            border: `1px solid ${t['--ui-border-subtle']}`,
            borderRadius: `${studio.radiusSmPx}px`,
            color: t['--ui-icon-default'],
          }}
        >
          <Save size={12} strokeWidth={sw} />
          <Undo2 size={12} strokeWidth={sw} />
          <Redo2 size={12} strokeWidth={sw} opacity={0.45} />
          <div style={{ width: 1, height: 11, background: t['--ui-border-default'] }} />
          <FlipHorizontal size={12} strokeWidth={sw} />
          <FlipVertical size={12} strokeWidth={sw} />
          <Layers size={12} strokeWidth={sw} />
          <Star size={12} strokeWidth={sw} />
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '3px 9px',
            background: t['--ui-bg-control'],
            border: `1px solid ${t['--ui-border-default']}`,
            borderRadius: `${studio.radiusSmPx}px`,
            color: t['--ui-text-primary'],
            fontSize: 10.5,
            fontWeight: 500,
          }}
        >
          <Columns2 size={11} strokeWidth={sw} color={t['--ui-accent']} />
          <span>{studio.spec.workspaceLabel}</span>
          <ChevronDown size={11} strokeWidth={sw} color={t['--ui-icon-muted']} />
        </div>
      </div>

      {/* Right: Zoom + Appearance Studio + Window Controls */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, color: t['--ui-icon-default'] }}>
        <div
          className="font-mono-ui"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 7,
            padding: '2px 8px',
            background: t['--ui-bg-input'],
            border: `1px solid ${t['--ui-border-subtle']}`,
            borderRadius: `${studio.radiusSmPx}px`,
            fontSize: 10.5,
            color: t['--ui-text-primary'],
          }}
        >
          <Minus size={10} strokeWidth={sw} color={t['--ui-icon-muted']} />
          <span>27.5%</span>
          <Plus size={10} strokeWidth={sw} color={t['--ui-icon-muted']} />
        </div>
        <Users size={13} strokeWidth={sw} />
        <div
          style={{
            width: 22,
            height: 22,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: `${studio.radiusSmPx}px`,
            background: highlightAppearanceBtn ? t['--ui-accent-subtle'] : 'transparent',
            border: highlightAppearanceBtn ? `1px solid ${t['--ui-accent-border']}` : '1px solid transparent',
            color: highlightAppearanceBtn ? t['--ui-accent'] : t['--ui-icon-default'],
          }}
        >
          <Palette size={13} strokeWidth={sw} />
        </div>
        <Settings size={13} strokeWidth={sw} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginLeft: 4, opacity: 0.6 }}>
          <Minus size={11} strokeWidth={1.5} />
          <Square size={10} strokeWidth={1.5} />
          <X size={12} strokeWidth={1.5} />
        </div>
      </div>
    </header>
  );
};

export const ToolOptionsBar: React.FC<{ studio: ResolvedStudio }> = ({ studio }) => {
  const t = studio.theme.tokens;
  const sw = studio.spec.appearance.iconStrokeWidth;
  return (
    <div
      style={{
        height: 36,
        background: t['--ui-bg-panel'],
        borderBottom: `1px solid ${t['--ui-border-default']}`,
        padding: '0 12px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        fontFamily: studio.fontSans,
        fontSize: 11,
        color: t['--ui-text-primary'],
        flexShrink: 0,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '3px 9px',
          background: t['--ui-bg-control'],
          border: `1px solid ${t['--ui-border-default']}`,
          borderRadius: `${studio.radiusSmPx}px`,
          fontWeight: 600,
        }}
      >
        <Paintbrush size={12} strokeWidth={sw} color={t['--ui-accent']} />
        <span>Loaded Impasto Oil</span>
        <ChevronDown size={11} strokeWidth={sw} color={t['--ui-icon-muted']} />
      </div>

      <div style={{ width: 1, height: 18, background: t['--ui-border-subtle'] }} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ color: t['--ui-text-muted'], fontSize: 10.5 }}>Mode</span>
        <div
          style={{
            padding: '3px 10px',
            background: t['--ui-bg-input'],
            border: `1px solid ${t['--ui-border-default']}`,
            borderRadius: `${studio.radiusSmPx}px`,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            fontSize: 10.5,
          }}
        >
          <span>Normal</span>
          <ChevronDown size={10} strokeWidth={sw} />
        </div>
      </div>

      <div style={{ width: 126 }}>
        <ScrubOrTrackSlider studio={studio} label="Size" valueText="42px" percent={56} compact />
      </div>
      <div style={{ width: 132 }}>
        <ScrubOrTrackSlider studio={studio} label="Opacity" valueText="100%" percent={100} checker compact />
      </div>
      <div style={{ width: 118 }}>
        <ScrubOrTrackSlider studio={studio} label="Flow" valueText="96%" percent={96} compact />
      </div>
      <div style={{ width: 96 }}>
        <ScrubOrTrackSlider studio={studio} label="Stab" valueText="9" percent={62} compact />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginLeft: 4 }}>
        {['Pressure', 'Smooth'].map((lbl) => (
          <span
            key={lbl}
            style={{
              padding: '3px 8px',
              borderRadius: `${studio.radiusSmPx}px`,
              background: t['--ui-accent-subtle'],
              border: `1px solid ${t['--ui-accent-border']}`,
              color: t['--ui-text-primary'],
              fontSize: 10.5,
              fontWeight: 500,
            }}
          >
            {lbl}
          </span>
        ))}
        <span
          style={{
            padding: '3px 8px',
            borderRadius: `${studio.radiusSmPx}px`,
            background: t['--ui-bg-control'],
            border: `1px solid ${t['--ui-border-subtle']}`,
            color: t['--ui-text-secondary'],
            fontSize: 10.5,
          }}
        >
          Erase Ink
        </span>
        <span
          style={{
            padding: '3px 9px',
            borderRadius: `${studio.radiusSmPx}px`,
            background: t['--ui-bg-control'],
            border: `1px solid ${t['--ui-border-default']}`,
            color: t['--ui-text-primary'],
            fontSize: 10.5,
            display: 'flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <SlidersHorizontal size={11} strokeWidth={sw} />
          Brush Studio
        </span>
      </div>
    </div>
  );
};

export const DocumentTabBar: React.FC<{ studio: ResolvedStudio }> = ({ studio }) => {
  const t = studio.theme.tokens;
  const tabs = [
    { name: 'sunlit_meadow *', active: false },
    { name: 'sepia_study *', active: false },
    { name: 'meri_portrait', active: true },
  ];
  return (
    <div
      style={{
        height: 28,
        background: t['--ui-bg-header'],
        borderBottom: `1px solid ${t['--ui-border-subtle']}`,
        padding: '0 8px',
        display: 'flex',
        alignItems: 'flex-end',
        gap: 4,
        fontFamily: studio.fontSans,
        fontSize: 11,
        flexShrink: 0,
      }}
    >
      {tabs.map((tab) => (
        <div
          key={tab.name}
          style={{
            height: 23,
            padding: '0 11px',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            background: tab.active ? t['--ui-bg-panel'] : 'transparent',
            color: tab.active ? t['--ui-text-primary'] : t['--ui-text-muted'],
            borderTop: tab.active ? `1px solid ${t['--ui-border-default']}` : '1px solid transparent',
            borderLeft: tab.active ? `1px solid ${t['--ui-border-default']}` : '1px solid transparent',
            borderRight: tab.active ? `1px solid ${t['--ui-border-default']}` : '1px solid transparent',
            borderBottom: tab.active ? `2px solid ${t['--ui-accent']}` : '2px solid transparent',
            borderTopLeftRadius: `${studio.radiusSmPx}px`,
            borderTopRightRadius: `${studio.radiusSmPx}px`,
            fontWeight: tab.active ? 600 : 400,
          }}
        >
          <span>{tab.name}</span>
          {tab.active && <X size={10} opacity={0.65} />}
        </div>
      ))}
      <div
        style={{
          height: 23,
          width: 24,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: t['--ui-text-muted'],
        }}
      >
        <Plus size={12} />
      </div>
    </div>
  );
};

export const StatusBar: React.FC<{ studio: ResolvedStudio }> = ({ studio }) => {
  const t = studio.theme.tokens;
  const sw = studio.spec.appearance.iconStrokeWidth;
  return (
    <footer
      style={{
        height: 28,
        background: t['--ui-bg-header'],
        borderTop: `1px solid ${t['--ui-border-subtle']}`,
        padding: '0 10px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        fontFamily: studio.fontSans,
        fontSize: 10.5,
        color: t['--ui-text-secondary'],
        flexShrink: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '2px 8px',
            background: t['--ui-bg-input'],
            border: `1px solid ${t['--ui-border-subtle']}`,
            borderRadius: `${studio.radiusSmPx}px`,
          }}
        >
          <span style={{ color: t['--ui-text-primary'], fontWeight: 600 }}>Brush</span>
          <span style={{ color: t['--ui-text-disabled'] }}>|</span>
          <span className="font-mono-ui" style={{ fontSize: 10 }}>
            Bézier
          </span>
          <span style={{ color: t['--ui-text-disabled'] }}>|</span>
          <span className="font-mono-ui" style={{ fontSize: 10, color: t['--ui-accent'], fontWeight: 600 }}>
            Stab: 9
          </span>
        </div>

        <div
          className="font-mono-ui"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '2px 8px',
            background: t['--ui-bg-input'],
            border: `1px solid ${t['--ui-border-subtle']}`,
            borderRadius: `${studio.radiusSmPx}px`,
            fontSize: 10,
          }}
        >
          <span style={{ color: t['--ui-text-primary'] }}>3800×2800px</span>
          <span style={{ color: t['--ui-text-muted'] }}>600dpi</span>
          <span style={{ color: t['--ui-text-disabled'] }}>|</span>
          <span style={{ color: t['--ui-accent'], fontWeight: 600 }}>Color RGB</span>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: '2px 7px',
            background: studio.spec.navigatorMode === 'split' ? t['--ui-accent-subtle'] : t['--ui-bg-input'],
            border: `1px solid ${studio.spec.navigatorMode === 'split' ? t['--ui-accent-border'] : t['--ui-border-subtle']}`,
            borderRadius: `${studio.radiusSmPx}px`,
            color: studio.spec.navigatorMode === 'split' ? t['--ui-accent'] : t['--ui-text-secondary'],
            fontSize: 10,
          }}
        >
          <Contrast size={11} strokeWidth={sw} />
          <span>Value</span>
        </div>
      </div>

      <div className="font-mono-ui" style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 10 }}>
        <span>
          Pos: <strong style={{ color: t['--ui-text-primary'] }}>1842, 1296px</strong>
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span>Pressure:</span>
          <div
            style={{
              width: 48,
              height: 4,
              background: t['--ui-bg-input'],
              borderRadius: 2,
              overflow: 'hidden',
            }}
          >
            <div style={{ width: '42%', height: '100%', background: t['--ui-accent'] }} />
          </div>
          <span style={{ color: t['--ui-text-primary'] }}>42%</span>
        </div>
        <span>
          Angle: <strong style={{ color: t['--ui-text-primary'] }}>0°</strong>
        </span>
        <span>
          Zoom: <strong style={{ color: t['--ui-text-primary'] }}>27.5%</strong>
        </span>
      </div>
    </footer>
  );
};

export const ToolStrip: React.FC<{ studio: ResolvedStudio; width?: number }> = ({ studio, width = 46 }) => {
  const t = studio.theme.tokens;
  const sw = studio.spec.appearance.iconStrokeWidth;
  const isCompact = studio.spec.appearance.density === 'compact';
  const isTablet = studio.spec.appearance.density === 'comfortable';
  const iconSize = isTablet ? 16 : isCompact ? 13 : 14;
  const btnSize = isTablet ? 34 : isCompact ? 26 : 30;

  const tools = [
    { icon: Paintbrush, active: true },
    { icon: Sparkles, active: false },
    { icon: Eraser, active: false },
    { icon: PenTool, active: false },
    { icon: PaintBucket, active: false },
    { icon: Blend, active: false },
    { icon: SquareDashed, active: false },
    { icon: Lasso, active: false },
    { icon: Move, active: false },
    { icon: Pipette, active: false },
    { icon: Type, active: false },
    { icon: Grid3x3, active: false },
    { icon: MessageSquare, active: false },
    { icon: Shapes, active: false },
    { icon: Box, active: false },
    { icon: Hand, active: false },
    { icon: ZoomIn, active: false },
  ];

  return (
    <PanelChrome
      studio={studio}
      style={{
        width,
        flexShrink: 0,
        height: '100%',
      }}
    >
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 0 10px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: isCompact ? 3 : 5 }}>
          {tools.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={idx}
                style={{
                  width: btnSize,
                  height: btnSize,
                  borderRadius: `${studio.radiusSmPx}px`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: item.active ? t['--ui-accent-subtle'] : 'transparent',
                  border: item.active ? `1px solid ${t['--ui-accent-border']}` : '1px solid transparent',
                  color: item.active ? t['--ui-accent'] : t['--ui-icon-default'],
                }}
              >
                <Icon size={iconSize} strokeWidth={sw} />
              </div>
            );
          })}
        </div>

        {/* FG / BG / Transparent Swatches */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
          <div style={{ position: 'relative', width: 26, height: 26 }}>
            <div
              style={{
                position: 'absolute',
                right: 0,
                bottom: 0,
                width: 16,
                height: 16,
                borderRadius: `${Math.min(3, studio.radiusSmPx)}px`,
                background: '#f5f2ec',
                border: `1px solid ${t['--ui-border-strong']}`,
              }}
            />
            <div
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: 17,
                height: 17,
                borderRadius: `${Math.min(3, studio.radiusSmPx)}px`,
                background: studio.spec.activeColorHex,
                border: `1.5px solid ${t['--ui-bg-panel']}`,
                boxShadow: `0 0 0 1px ${t['--ui-border-strong']}`,
              }}
            />
          </div>
          <div
            className={studio.isDark ? 'checker-bg-dark' : 'checker-bg-light'}
            style={{
              width: 22,
              height: 11,
              borderRadius: `${Math.min(3, studio.radiusSmPx)}px`,
              border: `1px solid ${t['--ui-border-default']}`,
            }}
          />
        </div>
      </div>
    </PanelChrome>
  );
};

export const CollapsedEdgeRail: React.FC<{
  studio: ResolvedStudio;
  side: 'left' | 'right';
}> = ({ studio, side }) => {
  const t = studio.theme.tokens;
  const sw = studio.spec.appearance.iconStrokeWidth;
  const icons =
    side === 'left'
      ? [Paintbrush, Eraser, PenTool, PaintBucket, Blend, Pipette, Lasso, Hand, ZoomIn]
      : [Layers, Palette, History, SlidersHorizontal, Grid3x3, Contrast, Maximize2];

  return (
    <PanelChrome
      studio={studio}
      style={{
        width: 50,
        height: '100%',
        flexShrink: 0,
      }}
    >
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 0',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
          {icons.map((Icon, idx) => {
            const active = side === 'left' && idx === 0;
            return (
              <div
                key={idx}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: `${studio.radiusMdPx}px`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: active ? t['--ui-accent-subtle'] : 'transparent',
                  border: active ? `1px solid ${t['--ui-accent-border']}` : '1px solid transparent',
                  color: active ? t['--ui-accent'] : t['--ui-icon-default'],
                }}
              >
                <Icon size={17} strokeWidth={sw} />
              </div>
            );
          })}
        </div>
        {side === 'left' ? (
          <div
            style={{
              width: 26,
              height: 26,
              borderRadius: '50%',
              background: studio.spec.activeColorHex,
              border: `2px solid ${t['--ui-border-strong']}`,
            }}
          />
        ) : (
          <div
            className="font-mono-ui"
            style={{ fontSize: 9, color: t['--ui-text-muted'], writingMode: 'vertical-rl' }}
          >
            DOCK
          </div>
        )}
      </div>
    </PanelChrome>
  );
};

export const SubToolPanel: React.FC<{
  studio: ResolvedStudio;
  flex?: number;
  tabsOverride?: Array<{ label: string; active?: boolean }>;
}> = ({ studio, flex = 1, tabsOverride }) => {
  const t = studio.theme.tokens;
  const isGrid = studio.spec.appearance.brushListStyle === 'grid';
  const isCompact = studio.spec.appearance.density === 'compact';
  const isManga = studio.spec.mangaScreentone;

  const brushes = isManga
    ? [
        { name: 'G-Pen', active: true, v: 4 },
        { name: 'Real G-Pen', active: false, v: 5 },
        { name: 'Maru Pen', active: false, v: 3 },
        { name: 'Turnip Pen', active: false, v: 1 },
        { name: 'Dry Rake', active: false, v: 2 },
        { name: 'Ink Wash', active: false, v: 0 },
      ]
    : [
        { name: 'Alla-Prima Oil', active: false, v: 1 },
        { name: 'Loaded Impasto', active: true, v: 0 },
        { name: 'Dry Bristle Rake', active: false, v: 2 },
        { name: 'Concept Matte', active: false, v: 3 },
        { name: 'Silky Portrait', active: false, v: 5 },
        { name: 'Canvas Scumble', active: false, v: 4 },
      ];

  const categories = isManga
    ? [
        { label: 'All', active: false },
        { label: 'Pen', active: true },
        { label: 'Sketch', active: false },
        { label: 'Brush', active: false },
      ]
    : [
        { label: 'All', active: false },
        { label: 'Pen', active: false },
        { label: 'Sketch', active: false },
        { label: 'Brush', active: true },
      ];

  return (
    <PanelChrome
      studio={studio}
      title={tabsOverride ? undefined : 'Sub Tool'}
      tabs={tabsOverride}
      style={{ flex }}
    >
      <div style={{ padding: isCompact ? 6 : 8, display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
        {/* Categories */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          {categories.map((cat) => (
            <span
              key={cat.label}
              style={{
                padding: '2px 6px',
                fontSize: 10,
                borderRadius: `${studio.radiusSmPx}px`,
                background: cat.active ? t['--ui-accent-subtle'] : 'transparent',
                color: cat.active ? t['--ui-text-primary'] : t['--ui-text-muted'],
                borderBottom: cat.active ? `1.5px solid ${t['--ui-accent']}` : '1.5px solid transparent',
                fontWeight: cat.active ? 600 : 400,
              }}
            >
              {cat.label}
            </span>
          ))}
        </div>

        {/* Brush List or Grid */}
        {isGrid ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, flex: 1 }}>
            {brushes.map((b) => (
              <div
                key={b.name}
                style={{
                  padding: '5px 6px',
                  borderRadius: `${studio.radiusSmPx}px`,
                  background: b.active ? t['--ui-accent-subtle'] : t['--ui-bg-control'],
                  border: `1px solid ${b.active ? t['--ui-accent-border'] : t['--ui-border-subtle']}`,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 4,
                }}
              >
                <BrushStrokeSvg
                  variant={b.v}
                  color={b.active ? t['--ui-text-primary'] : t['--ui-text-secondary']}
                  width={56}
                  height={15}
                />
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: b.active ? 600 : 500,
                    color: b.active ? t['--ui-text-primary'] : t['--ui-text-secondary'],
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {b.name}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {brushes.map((b) => (
              <div
                key={b.name}
                style={{
                  height: isCompact ? 24 : 28,
                  padding: '0 7px',
                  borderRadius: `${studio.radiusSmPx}px`,
                  background: b.active ? t['--ui-accent-subtle'] : 'transparent',
                  border: `1px solid ${b.active ? t['--ui-accent-border'] : 'transparent'}`,
                  borderLeft: b.active ? `2px solid ${t['--ui-accent']}` : '2px solid transparent',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: b.active ? 600 : 400,
                    color: b.active ? t['--ui-text-primary'] : t['--ui-text-secondary'],
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {b.name}
                </span>
                <BrushStrokeSvg
                  variant={b.v}
                  color={b.active ? t['--ui-text-primary'] : t['--ui-text-muted']}
                  width={48}
                  height={14}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </PanelChrome>
  );
};

export const ToolPropertyPanel: React.FC<{ studio: ResolvedStudio; flex?: number }> = ({
  studio,
  flex = 1.15,
}) => {
  const t = studio.theme.tokens;
  const rows = [
    { label: 'Ink', value: '96%' },
    { label: 'Brush Tip', value: '90%' },
    { label: 'Stabilization', value: '9' },
    { label: 'Blending & Mixing', value: 'Pigment', accent: true },
    { label: 'Texture & Spray', value: '28%' },
    { label: 'Dynamics & Jitter', value: '' },
  ];

  return (
    <PanelChrome studio={studio} title="Tool Property" style={{ flex }}>
      <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {/* Live Stroke Preview + Studio Button */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <div
            style={{
              flex: 1,
              height: 30,
              background: t['--ui-bg-input'],
              border: `1px solid ${t['--ui-border-subtle']}`,
              borderRadius: `${studio.radiusSmPx}px`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <BrushStrokeSvg variant={0} color={t['--ui-text-primary']} width={104} height={18} />
          </div>
          <div
            style={{
              height: 30,
              padding: '0 8px',
              background: t['--ui-bg-control'],
              border: `1px solid ${t['--ui-border-default']}`,
              borderRadius: `${studio.radiusSmPx}px`,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 10,
              color: t['--ui-text-primary'],
            }}
          >
            <SlidersHorizontal size={11} />
            <span>Studio</span>
          </div>
        </div>

        <ScrubOrTrackSlider studio={studio} label="Size" valueText="42px" percent={56} />
        <ScrubOrTrackSlider studio={studio} label="Opacity" valueText="100%" percent={100} checker />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 2 }}>
          {rows.map((r) => (
            <div
              key={r.label}
              style={{
                height: 22,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0 2px',
                borderTop: `1px solid ${t['--ui-border-subtle']}`,
                fontSize: 10.5,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, color: t['--ui-text-secondary'] }}>
                <ChevronRight size={10} opacity={0.6} />
                <span>{r.label}</span>
              </div>
              <span
                className="font-mono-ui"
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  color: r.accent ? t['--ui-success'] : t['--ui-text-primary'],
                }}
              >
                {r.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </PanelChrome>
  );
};

export const BrushSizePanel: React.FC<{ studio: ResolvedStudio; flex?: number }> = ({
  studio,
  flex = 0.85,
}) => {
  const t = studio.theme.tokens;
  const sizes = [
    { label: '0.5', r: 1.5 },
    { label: '1', r: 2 },
    { label: '2', r: 2.8 },
    { label: '4', r: 3.6 },
    { label: '6', r: 4.5 },
    { label: '10', r: 5.5 },
    { label: '15', r: 6.8 },
    { label: '25', r: 8.2 },
    { label: '40', r: 9.8, active: true },
    { label: '60', r: 11.2 },
    { label: '80', r: 12.6 },
    { label: '120', r: 14 },
    { label: '150', r: 15.2 },
    { label: '200', r: 16.5 },
    { label: '250', r: 17.5 },
  ];

  return (
    <PanelChrome studio={studio} title="Brush Size" style={{ flex }}>
      <div style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 10,
            padding: '2px 4px',
          }}
        >
          <span style={{ color: t['--ui-text-primary'], fontWeight: 600 }}>
            {studio.spec.mangaScreentone ? 'G-Pen' : 'Loaded Impasto Oil'}
          </span>
          <span className="font-mono-ui" style={{ color: t['--ui-accent'], fontWeight: 600 }}>
            {studio.spec.mangaScreentone ? '12px' : '42px'}
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 3, flex: 1 }}>
          {sizes.map((s) => (
            <div
              key={s.label}
              style={{
                borderRadius: `${studio.radiusSmPx}px`,
                background: s.active ? t['--ui-accent-subtle'] : t['--ui-bg-input'],
                border: `1px solid ${s.active ? t['--ui-accent-border'] : t['--ui-border-subtle']}`,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '4px 2px 3px',
              }}
            >
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '100%',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: Math.min(18, s.r),
                    height: Math.min(18, s.r),
                    borderRadius: '50%',
                    background: s.active ? t['--ui-accent'] : t['--ui-text-primary'],
                    opacity: s.active ? 1 : 0.85,
                  }}
                />
              </div>
              <span className="font-mono-ui" style={{ fontSize: 8.5, color: t['--ui-text-muted'] }}>
                {s.label}
              </span>
            </div>
          ))}
        </div>
      </div>
    </PanelChrome>
  );
};

/** Signature Ink Studio floating vertical Size/Opacity edge bar next to tool dock */
export const FloatingVerticalBrushPill: React.FC<{
  studio: ResolvedStudio;
  left?: number;
  right?: number;
}> = ({ studio, left, right }) => {
  const t = studio.theme.tokens;
  return (
    <div
      style={{
        position: 'absolute',
        left,
        right,
        top: 410,
        width: 22,
        height: 248,
        background: t['--ui-bg-floating'],
        border: `1px solid ${t['--ui-border-default']}`,
        borderRadius: 99,
        boxShadow: t['--ui-shadow-floating'],
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '10px 0',
        zIndex: 12,
      }}
    >
      {/* Size Track */}
      <div style={{ position: 'relative', width: 4, height: 92, background: t['--ui-bg-input'], borderRadius: 4 }}>
        <div
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            height: '58%',
            background: t['--ui-accent'],
            borderRadius: 4,
          }}
        />
        <div
          style={{
            position: 'absolute',
            bottom: '55%',
            left: -3,
            width: 10,
            height: 4,
            borderRadius: 2,
            background: t['--ui-text-primary'],
          }}
        />
      </div>
      {/* Active Color Chip */}
      <div
        style={{
          width: 12,
          height: 12,
          borderRadius: 3,
          background: studio.spec.activeColorHex,
          border: `1px solid ${t['--ui-border-strong']}`,
        }}
      />
      {/* Opacity Track */}
      <div
        className={studio.isDark ? 'checker-bg-dark' : 'checker-bg-light'}
        style={{
          width: 8,
          height: 86,
          borderRadius: 4,
          border: `1px solid ${t['--ui-border-subtle']}`,
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        <div
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            height: '88%',
            background: t['--ui-accent-subtle'],
            borderTop: `2px solid ${t['--ui-accent']}`,
          }}
        />
      </div>
    </div>
  );
};
