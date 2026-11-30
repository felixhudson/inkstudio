import React, { useEffect, useRef } from 'react';
import {
  Check,
  ChevronDown,
  Columns2,
  Contrast,
  Droplet,
  Eraser,
  Eye,
  FlipHorizontal,
  FolderPlus,
  History,
  Layers,
  Lock,
  Maximize2,
  Moon,
  Paintbrush,
  Palette,
  Pin,
  Pipette,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  SquareDashed,
  Sun,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  ACCENT_PIGMENTS,
  BUILT_IN_ACCENT_PIGMENT_IDS,
  BUILT_IN_LOOK_PRESET_IDS,
  BuiltInAccentPigmentId,
  BuiltInLookPresetId,
  ChromeStyle,
  CornerRadiusPreset,
  LOOK_PRESETS,
  createAppearanceFromPreset,
} from '@ink/types/appearance';
import { oklchToHex, resolveAppearanceTokens } from '@ink/utils/themeEngine';
import {
  DEFAULT_SPHERE_LIGHTING,
  buildSphereGeometryLut,
  renderSphereFromLut,
  updateSphereLightingLut,
} from '@ink/utils/sphereColorMath';
import { hexToHsv } from '@ink/utils/colorUtils';
import { ResolvedStudio } from '../studioConfigs';
import { PanelChrome, ScrubOrTrackSlider } from './CorePanels';

const MERI_THUMB_URL = '/assets/meri_ink_2x.png';

/** High-DPI authentic HSV Color Wheel (conic hue ring + SV square + crisp reticles) */
export const ColorWheelWidget: React.FC<{
  studio: ResolvedStudio;
  size?: number;
  hex?: string;
}> = ({ studio, size = 148, hex }) => {
  const activeHex = hex ?? studio.spec.activeColorHex;
  const hsv = hexToHsv(activeHex);
  const ringThickness = Math.max(12, Math.round(size * 0.115));
  const innerSize = size - ringThickness * 2;
  const svBox = Math.round(innerSize * 0.66);
  const hueRad = ((hsv.h - 90) * Math.PI) / 180;
  const ringR = size / 2 - ringThickness / 2;
  const hueX = size / 2 + Math.cos(hueRad) * ringR;
  const hueY = size / 2 + Math.sin(hueRad) * ringR;
  const svX = hsv.s * svBox;
  const svY = (1 - hsv.v) * svBox;

  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      {/* Hue Ring */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: '50%',
          background:
            'conic-gradient(from 0deg, #ff2a2a, #ffae00, #d4ff00, #00e640, #00d9ff, #1a66ff, #9b26ff, #ff1a9b, #ff2a2a)',
          WebkitMask: `radial-gradient(farthest-side, transparent calc(100% - ${ringThickness}px), #000 calc(100% - ${ringThickness - 0.5}px))`,
          mask: `radial-gradient(farthest-side, transparent calc(100% - ${ringThickness}px), #000 calc(100% - ${ringThickness - 0.5}px))`,
        }}
      />
      {/* Hue Reticle */}
      <div
        style={{
          position: 'absolute',
          left: hueX - 6,
          top: hueY - 6,
          width: 12,
          height: 12,
          borderRadius: '50%',
          border: '2px solid #ffffff',
          boxShadow: '0 0 0 1px rgba(0,0,0,0.65)',
        }}
      />
      {/* Inner SV Square */}
      <div
        style={{
          position: 'absolute',
          left: (size - svBox) / 2,
          top: (size - svBox) / 2,
          width: svBox,
          height: svBox,
          borderRadius: 2,
          backgroundColor: `hsl(${hsv.h}, 100%, 50%)`,
          backgroundImage:
            'linear-gradient(to top, #000000, transparent), linear-gradient(to right, #ffffff, transparent)',
          boxShadow: '0 0 0 1px rgba(0,0,0,0.45)',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: svX - 5,
            top: svY - 5,
            width: 10,
            height: 10,
            borderRadius: '50%',
            border: '2px solid #ffffff',
            boxShadow: '0 0 0 1px rgba(0,0,0,0.75)',
          }}
        />
      </div>
    </div>
  );
};

/** Real Ink Studio 3D Color Sphere rendered live using `@ink/utils/sphereColorMath` */
export const Real3DSphereCanvas: React.FC<{ hex: string; size?: number }> = ({ hex, size = 152 }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = 2;
    const px = size * dpr;
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const lut = buildSphereGeometryLut(px, px, 0.465);
    const lighting = {
      ...DEFAULT_SPHERE_LIGHTING,
      lightAzimuth: -38,
      lightElevation: 38,
      lightIntensity: 1.08,
      saturation: 1.0,
      contrast: 1.15,
      roughness: 0.48,
      specularStrength: 0.42,
      bounceIntensity: 0.30,
      shadowDepth: 0.86,
      ambientIntensity: 0.10,
      lightTint: 0.28,
      rimIntensity: 0.16,
      subsurface: 0.18,
    };
    updateSphereLightingLut(lut, lighting);

    const baseHsv = hexToHsv(hex);
    const slots = {
      base: { h: baseHsv.h, s: Math.max(0.28, baseHsv.s), v: Math.max(0.72, baseHsv.v) },
      shadow: { h: (baseHsv.h + 185) % 360, s: 0.36, v: 0.34 },
      light: { h: (baseHsv.h + 14) % 360, s: 0.18, v: 0.98 },
      rim: { h: (baseHsv.h + 205) % 360, s: 0.25, v: 0.82 },
    };

    renderSphereFromLut(ctx, lut, slots, lighting);

    // Draw crisp sample reticle on the lit face of the sphere
    ctx.beginPath();
    ctx.arc(px * 0.38, px * 0.37, 13, 0, Math.PI * 2);
    ctx.fillStyle = hex;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.stroke();
  }, [hex, size]);

  return <canvas ref={canvasRef} style={{ width: size, height: size, display: 'block' }} />;
};

export const NavigatorPanel: React.FC<{ studio: ResolvedStudio; flex?: number }> = ({
  studio,
  flex = 0.85,
}) => {
  const t = studio.theme.tokens;
  const mode = studio.spec.navigatorMode ?? 'color';
  const sw = studio.spec.appearance.iconStrokeWidth;

  return (
    <PanelChrome
      studio={studio}
      tabs={[
        { label: 'Nav', active: true },
        { label: 'SubView', active: false },
        { label: 'Info', active: false },
      ]}
      style={{ flex }}
    >
      <div style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
        {/* Live Mini Canvas Preview (supports Color / Split CLR|B/W / B/W) */}
        <div
          style={{
            position: 'relative',
            flex: 1,
            minHeight: 96,
            background: '#050505',
            borderRadius: `${studio.radiusSmPx}px`,
            border: `1px solid ${t['--ui-border-default']}`,
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {/* Full Color Base */}
          <img
            src={MERI_THUMB_URL}
            alt=""
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              filter: mode === 'bw' ? 'grayscale(1) contrast(1.06)' : 'none',
            }}
          />

          {/* Split Right Half Grayscale Overlay */}
          {mode === 'split' && (
            <>
              <img
                src={MERI_THUMB_URL}
                alt=""
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                  filter: 'grayscale(1) contrast(1.05)',
                  clipPath: 'inset(0 0 0 50%)',
                }}
              />
              {/* Crisp Vertical Split Divider + Handle */}
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: '50%',
                  width: 1.5,
                  background: t['--ui-accent'],
                  transform: 'translateX(-50%)',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  top: '50%',
                  left: '50%',
                  transform: 'translate(-50%, -50%)',
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  background: t['--ui-bg-panel'],
                  border: `1.5px solid ${t['--ui-accent']}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 7,
                  color: t['--ui-text-primary'],
                  fontWeight: 700,
                }}
              >
                ||
              </div>
              <span
                className="font-mono-ui"
                style={{
                  position: 'absolute',
                  top: 5,
                  left: 5,
                  padding: '1px 4px',
                  fontSize: 8.5,
                  fontWeight: 700,
                  background: 'rgba(10,10,12,0.78)',
                  color: '#f2ece2',
                  borderRadius: 2,
                }}
              >
                CLR
              </span>
              <span
                className="font-mono-ui"
                style={{
                  position: 'absolute',
                  top: 5,
                  right: 5,
                  padding: '1px 4px',
                  fontSize: 8.5,
                  fontWeight: 700,
                  background: 'rgba(10,10,12,0.78)',
                  color: '#f2ece2',
                  borderRadius: 2,
                }}
              >
                B/W
              </span>
            </>
          )}

          {/* Red Active Viewport Indicator Frame */}
          <div
            style={{
              position: 'absolute',
              inset: 4,
              border: `1px solid ${mode === 'split' ? t['--ui-accent'] : 'rgba(228,114,97,0.7)'}`,
              pointerEvents: 'none',
            }}
          />
        </div>

        {/* Zoom + Mode Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <div
            style={{
              display: 'flex',
              background: t['--ui-bg-input'],
              border: `1px solid ${t['--ui-border-subtle']}`,
              borderRadius: `${studio.radiusSmPx}px`,
              padding: 1.5,
              gap: 2,
              fontSize: 9.5,
            }}
          >
            {(['color', 'split', 'bw'] as const).map((m) => {
              const active = mode === m;
              return (
                <span
                  key={m}
                  style={{
                    padding: '1px 6px',
                    borderRadius: `${Math.max(1, studio.radiusSmPx - 1)}px`,
                    background: active ? t['--ui-accent-subtle'] : 'transparent',
                    color: active ? t['--ui-accent'] : t['--ui-text-muted'],
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  {m === 'color' ? 'Color' : m === 'split' ? 'Split' : 'B/W'}
                </span>
              );
            })}
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 9.5,
              color: t['--ui-text-secondary'],
            }}
          >
            <Contrast size={10} strokeWidth={sw} />
            <span className="font-mono-ui">27.5%</span>
          </div>
        </div>
      </div>
    </PanelChrome>
  );
};

export const ColorWheelPanel: React.FC<{ studio: ResolvedStudio; flex?: number }> = ({
  studio,
  flex = 1.0,
}) => {
  const t = studio.theme.tokens;
  const swatches = ['#C89B62', '#8B4A3A', '#3D4732', '#262320', '#E6D9C3', '#5EA1DF'];
  return (
    <PanelChrome
      studio={studio}
      tabs={[
        { label: 'Color', active: true },
        { label: 'Sliders', active: false },
        { label: 'Sets', active: false },
      ]}
      style={{ flex }}
    >
      <div
        style={{
          padding: 8,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 7,
          flex: 1,
        }}
      >
        <div
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
          }}
        >
          <span className="font-mono-ui" style={{ fontSize: 10, color: t['--ui-text-primary'], fontWeight: 600 }}>
            {studio.spec.activeColorHex.toUpperCase()}
          </span>
          <div style={{ display: 'flex', gap: 3 }}>
            {swatches.map((hex) => (
              <div
                key={hex}
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: `${Math.min(3, studio.radiusSmPx)}px`,
                  background: hex,
                  border: `1px solid ${t['--ui-border-default']}`,
                }}
              />
            ))}
          </div>
        </div>

        <ColorWheelWidget studio={studio} size={146} />
      </div>
    </PanelChrome>
  );
};

export const ColorSlidersPanel: React.FC<{ studio: ResolvedStudio; flex?: number }> = ({
  studio,
  flex = 0.72,
}) => {
  const t = studio.theme.tokens;
  const channels = [
    { label: 'H', val: '34°', pct: 18, grad: 'linear-gradient(90deg, #e44, #dd0, #0c4, #0bd, #35f, #d3d, #e44)' },
    { label: 'S', val: '51%', pct: 51, grad: 'linear-gradient(90deg, #9a9690, #d99b4e)' },
    { label: 'V', val: '78%', pct: 78, grad: 'linear-gradient(90deg, #111111, #c89b62)' },
    { label: 'R', val: '200', pct: 78, grad: 'linear-gradient(90deg, #221a16, #e45c4c)' },
    { label: 'G', val: '155', pct: 61, grad: 'linear-gradient(90deg, #162218, #78c47e)' },
    { label: 'B', val: '98', pct: 38, grad: 'linear-gradient(90deg, #141926, #5c9ce6)' },
  ];

  return (
    <PanelChrome
      studio={studio}
      tabs={[
        { label: 'Sliders', active: true },
        { label: 'Wheel', active: false },
      ]}
      style={{ flex }}
    >
      <div style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 7, flex: 1 }}>
        {channels.map((ch) => (
          <div key={ch.label} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              className="font-mono-ui"
              style={{ width: 12, fontSize: 9.5, color: t['--ui-text-muted'], fontWeight: 600 }}
            >
              {ch.label}
            </span>
            <div style={{ position: 'relative', flex: 1, height: 8, display: 'flex', alignItems: 'center' }}>
              <div
                style={{
                  width: '100%',
                  height: 4,
                  borderRadius: studio.radiusSmPx,
                  background: ch.grad,
                  border: `1px solid ${t['--ui-border-subtle']}`,
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  left: `calc(${ch.pct}% - 4px)`,
                  width: 8,
                  height: 10,
                  borderRadius: studio.spec.appearance.cornerRadius === 'sharp' ? 1 : 3,
                  background: t['--ui-text-primary'],
                  border: `1.5px solid ${t['--ui-accent']}`,
                }}
              />
            </div>
            <span
              className="font-mono-ui"
              style={{ width: 26, textAlign: 'right', fontSize: 9.5, color: t['--ui-text-primary'] }}
            >
              {ch.val}
            </span>
          </div>
        ))}
      </div>
    </PanelChrome>
  );
};

export const LayersPanel: React.FC<{ studio: ResolvedStudio; flex?: number }> = ({
  studio,
  flex = 1.2,
}) => {
  const t = studio.theme.tokens;
  const thumbSize =
    studio.spec.appearance.layerThumbSize === 'large'
      ? 44
      : studio.spec.appearance.layerThumbSize === 'compact'
        ? 24
        : 32;
  const sw = studio.spec.appearance.iconStrokeWidth;

  const layers = [
    { name: 'Ribbon Highlights', mode: 'Screen 64%', active: false, thumb: 'glaze' },
    { name: 'meri_portrait', mode: 'Normal 100%', active: true, thumb: 'meri' },
    { name: 'Chiaroscuro Ground', mode: 'Multiply', active: false, thumb: 'dark' },
    { name: 'Background', mode: 'Locked', active: false, thumb: 'bg', locked: true },
  ];

  return (
    <PanelChrome
      studio={studio}
      tabs={[
        { label: 'Layer', active: true },
        { label: 'Hist', active: false },
        { label: 'Action', active: false },
      ]}
      style={{ flex }}
    >
      <div style={{ padding: 7, display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
        {/* Blend Mode + Opacity */}
        <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
          <div
            style={{
              width: 86,
              height: 22,
              padding: '0 6px',
              background: t['--ui-bg-input'],
              border: `1px solid ${t['--ui-border-default']}`,
              borderRadius: `${studio.radiusSmPx}px`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 10,
            }}
          >
            <span>Normal</span>
            <ChevronDown size={10} />
          </div>
          <div style={{ flex: 1 }}>
            <ScrubOrTrackSlider studio={studio} label="" valueText="100%" percent={100} checker compact />
          </div>
        </div>

        {/* Layer Rows */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: 1 }}>
          {layers.map((lyr) => (
            <div
              key={lyr.name}
              style={{
                padding: '4px 6px',
                borderRadius: `${studio.radiusSmPx}px`,
                background: lyr.active ? t['--ui-accent-subtle'] : 'transparent',
                border: `1px solid ${lyr.active ? t['--ui-accent-border'] : t['--ui-border-subtle']}`,
                borderLeft: lyr.active ? `2px solid ${t['--ui-accent']}` : `1px solid ${t['--ui-border-subtle']}`,
                display: 'flex',
                alignItems: 'center',
                gap: 7,
              }}
            >
              <Eye size={11} strokeWidth={sw} color={lyr.active ? t['--ui-accent'] : t['--ui-icon-muted']} />
              <div
                style={{
                  width: Math.round(thumbSize * 1.25),
                  height: thumbSize,
                  borderRadius: `${Math.min(3, studio.radiusSmPx)}px`,
                  border: `1px solid ${t['--ui-border-default']}`,
                  overflow: 'hidden',
                  background: lyr.thumb === 'bg' ? '#090909' : '#141414',
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {lyr.thumb === 'meri' && (
                  <img src={MERI_THUMB_URL} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                )}
                {lyr.thumb === 'glaze' && (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      background:
                        'radial-gradient(circle at 55% 42%, rgba(235,212,174,0.45), transparent 68%)',
                    }}
                  />
                )}
                {lyr.thumb === 'dark' && (
                  <div
                    style={{
                      width: '100%',
                      height: '100%',
                      background: 'linear-gradient(135deg, #2a2118, #080706)',
                    }}
                  />
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 10.5,
                    fontWeight: lyr.active ? 600 : 400,
                    color: lyr.active ? t['--ui-text-primary'] : t['--ui-text-secondary'],
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {lyr.name}
                </div>
                <div className="font-mono-ui" style={{ fontSize: 8.5, color: t['--ui-text-muted'] }}>
                  {lyr.mode}
                </div>
              </div>
              {lyr.locked && <Lock size={10} color={t['--ui-icon-muted']} />}
              {studio.spec.mangaScreentone && lyr.active && (
                <span className="font-mono-ui" style={{ fontSize: 8.5, color: t['--ui-accent'], fontWeight: 700 }}>
                  60L
                </span>
              )}
            </div>
          ))}
        </div>

        {/* Manga Screentone / Expression Footer */}
        <div
          style={{
            borderTop: `1px solid ${t['--ui-border-subtle']}`,
            paddingTop: 5,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            color: t['--ui-icon-muted'],
            fontSize: 9.5,
          }}
        >
          <div style={{ display: 'flex', gap: 9, alignItems: 'center' }}>
            <Plus size={12} strokeWidth={sw} />
            <FolderPlus size={12} strokeWidth={sw} />
            <Layers size={12} strokeWidth={sw} />
            <Trash2 size={11} strokeWidth={sw} />
          </div>
          <span className="font-mono-ui" style={{ color: studio.spec.mangaScreentone ? t['--ui-accent'] : t['--ui-text-muted'] }}>
            {studio.spec.mangaScreentone ? 'Tone · 60 LPI' : 'RGB · 16-bit'}
          </span>
        </div>
      </div>
    </PanelChrome>
  );
};

export const QuickAccessPanel: React.FC<{ studio: ResolvedStudio; flex?: number }> = ({
  studio,
  flex = 1.0,
}) => {
  const t = studio.theme.tokens;
  const sw = studio.spec.appearance.iconStrokeWidth;
  const actions = [
    { label: 'Flip H', icon: FlipHorizontal },
    { label: 'Clear', icon: Trash2 },
    { label: 'Merge', icon: Layers },
    { label: 'Save', icon: Save },
    { label: 'Undo', icon: Undo2 },
    { label: 'Redo', icon: Redo2 },
    { label: 'New Lyr', icon: Plus },
    { label: 'Reset', icon: RotateCcw },
    { label: 'Brush', icon: Paintbrush, active: true },
    { label: 'Eraser', icon: Eraser },
    { label: 'Ink Blk', swatch: '#111111' },
    { label: 'Paper', swatch: '#f3efe7' },
  ];

  return (
    <PanelChrome studio={studio} title="Quick Access" style={{ flex }}>
      <div
        style={{
          padding: 6,
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 4,
          flex: 1,
        }}
      >
        {actions.map((a) => {
          const Icon = a.icon;
          return (
            <div
              key={a.label}
              style={{
                borderRadius: `${studio.radiusSmPx}px`,
                background: a.active ? t['--ui-accent-subtle'] : t['--ui-bg-control'],
                border: `1px solid ${a.active ? t['--ui-accent-border'] : t['--ui-border-subtle']}`,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                padding: '6px 2px',
              }}
            >
              {Icon ? (
                <Icon
                  size={13}
                  strokeWidth={sw}
                  color={a.active ? t['--ui-accent'] : t['--ui-icon-default']}
                />
              ) : (
                <div
                  style={{
                    width: 13,
                    height: 13,
                    borderRadius: 2,
                    background: a.swatch,
                    border: `1px solid ${t['--ui-border-strong']}`,
                  }}
                />
              )}
              <span
                style={{
                  fontSize: 8.5,
                  color: a.active ? t['--ui-text-primary'] : t['--ui-text-secondary'],
                  fontWeight: a.active ? 600 : 400,
                }}
              >
                {a.label}
              </span>
            </div>
          );
        })}
      </div>
    </PanelChrome>
  );
};

export const HistoryPanel: React.FC<{ studio: ResolvedStudio; flex?: number }> = ({
  studio,
  flex = 0.52,
}) => {
  const t = studio.theme.tokens;
  const steps = [
    { name: 'Oil Impasto Glaze', time: '03:24:11', active: false },
    { name: 'Split Value Check', time: '03:26:48', active: false },
    { name: 'Ribbon Highlights', time: '03:27:25', active: true },
  ];
  return (
    <PanelChrome studio={studio} title="History" style={{ flex }}>
      <div style={{ padding: 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
        {steps.map((s) => (
          <div
            key={s.name}
            style={{
              padding: '3px 6px',
              borderRadius: `${studio.radiusSmPx}px`,
              background: s.active ? t['--ui-accent-subtle'] : 'transparent',
              borderLeft: s.active ? `2px solid ${t['--ui-accent']}` : '2px solid transparent',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: 9.5,
            }}
          >
            <span style={{ color: s.active ? t['--ui-text-primary'] : t['--ui-text-secondary'], fontWeight: s.active ? 600 : 400 }}>
              {s.name}
            </span>
            <span className="font-mono-ui" style={{ fontSize: 8.5, color: t['--ui-text-muted'] }}>
              {s.time}
            </span>
          </div>
        ))}
      </div>
    </PanelChrome>
  );
};

/** Detached Floating 3D Color Sphere Palette Window (Left-Handed Sumi & Nocturne Ochre) */
export const FloatingSphereWindow: React.FC<{
  studio: ResolvedStudio;
  left?: number;
  right?: number;
  top?: number;
}> = ({ studio, left = 250, right, top = 212 }) => {
  const t = studio.theme.tokens;
  const sw = studio.spec.appearance.iconStrokeWidth;
  return (
    <div
      style={{
        position: 'absolute',
        left: right === undefined ? left : undefined,
        right,
        top,
        width: 214,
        background: t['--ui-bg-floating'],
        border: `1px solid ${t['--ui-border-default']}`,
        borderRadius: `${studio.radiusLgPx}px`,
        boxShadow: t['--ui-shadow-popover'],
        overflow: 'hidden',
        zIndex: 25,
        fontFamily: studio.fontSans,
        color: t['--ui-text-primary'],
      }}
    >
      {/* Floating Header */}
      <div
        style={{
          height: 26,
          padding: '0 8px',
          background: t['--ui-bg-header'],
          borderBottom: `1px solid ${t['--ui-border-subtle']}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 10.5,
          fontWeight: 600,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: t['--ui-accent'],
            }}
          />
          <span>Color Sphere</span>
        </div>
        <div style={{ display: 'flex', gap: 6, color: t['--ui-icon-muted'] }}>
          <Pin size={10} strokeWidth={sw} />
          <X size={11} strokeWidth={sw} />
        </div>
      </div>

      <div style={{ padding: 10, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
        {/* Current vs Previous Swatch Bar */}
        <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 6 }}>
          <div
            style={{
              flex: 1,
              height: 14,
              borderRadius: 3,
              overflow: 'hidden',
              display: 'flex',
              border: `1px solid ${t['--ui-border-default']}`,
            }}
          >
            <div style={{ flex: 1, background: '#8E6D43' }} />
            <div style={{ flex: 1, background: studio.spec.activeColorHex }} />
          </div>
          <Pipette size={11} strokeWidth={sw} color={t['--ui-icon-muted']} />
        </div>

        {/* Real 3D Lit Sphere */}
        <Real3DSphereCanvas hex={studio.spec.activeColorHex} size={146} />

        {/* Lighting Slot Pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: t['--ui-icon-muted'] }}>
          <Moon size={11} strokeWidth={sw} />
          <Droplet size={11} strokeWidth={sw} color={t['--ui-accent']} />
          <Sun size={11} strokeWidth={sw} />
          <Sparkles size={11} strokeWidth={sw} />
        </div>

        {/* Compact Chroma / Value / Light bars */}
        <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 5 }}>
          <ScrubOrTrackSlider studio={studio} label="Chroma" valueText="44%" percent={44} compact />
          <ScrubOrTrackSlider studio={studio} label="Value" valueText="78%" percent={78} compact />
          <ScrubOrTrackSlider studio={studio} label="Light" valueText="100%" percent={84} compact />
        </div>

        <div
          className="font-mono-ui"
          style={{
            width: '100%',
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: 9.5,
            color: t['--ui-text-muted'],
            paddingTop: 3,
            borderTop: `1px solid ${t['--ui-border-subtle']}`,
          }}
        >
          <span style={{ color: t['--ui-text-primary'], fontWeight: 600 }}>
            {studio.spec.activeColorHex.toUpperCase()}
          </span>
          <span>217, 162, 85</span>
        </div>
      </div>
    </div>
  );
};

/** Detached Floating Quick Brush Favorites Strip */
export const FloatingQuickFavoritesWindow: React.FC<{
  studio: ResolvedStudio;
  right?: number;
  top?: number;
}> = ({ studio, right = 266, top = 264 }) => {
  const t = studio.theme.tokens;
  const favs = [
    { name: 'Impasto Oil', tag: 'OIL', active: true, color: '#d9a255' },
    { name: 'Dry Bristle', tag: 'TEX', active: false, color: '#a88356' },
    { name: '2B Graphite', tag: 'SKT', active: false, color: '#8f8980' },
    { name: 'Soft Glaze', tag: 'BLD', active: false, color: '#7bb583' },
    { name: 'G-Pen Ink', tag: 'INK', active: false, color: '#e47261' },
    { name: 'Filbert Rake', tag: 'OIL', active: false, color: '#d9a255' },
  ];

  return (
    <div
      style={{
        position: 'absolute',
        right,
        top,
        width: 186,
        background: t['--ui-bg-floating'],
        border: `1px solid ${t['--ui-border-default']}`,
        borderRadius: `${studio.radiusLgPx}px`,
        boxShadow: t['--ui-shadow-popover'],
        overflow: 'hidden',
        zIndex: 24,
        fontFamily: studio.fontSans,
      }}
    >
      <div
        style={{
          height: 24,
          padding: '0 8px',
          background: t['--ui-bg-header'],
          borderBottom: `1px solid ${t['--ui-border-subtle']}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 10,
          fontWeight: 600,
          color: t['--ui-text-secondary'],
        }}
      >
        <span>Quick Favorites</span>
        <span className="font-mono-ui" style={{ fontSize: 9, color: t['--ui-accent'] }}>
          6 PINNED
        </span>
      </div>
      <div style={{ padding: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {favs.map((f) => (
          <div
            key={f.name}
            style={{
              height: 28,
              padding: '0 7px',
              borderRadius: `${studio.radiusSmPx}px`,
              background: f.active ? t['--ui-accent-subtle'] : t['--ui-bg-control'],
              border: `1px solid ${f.active ? t['--ui-accent-border'] : t['--ui-border-subtle']}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <div style={{ width: 3, height: 14, borderRadius: 2, background: f.color }} />
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: f.active ? 600 : 400,
                  color: f.active ? t['--ui-text-primary'] : t['--ui-text-secondary'],
                }}
              >
                {f.name}
              </span>
            </div>
            <span className="font-mono-ui" style={{ fontSize: 8.5, color: t['--ui-text-muted'] }}>
              {f.tag}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

/** Detached Floating SubView Reference Window (Act 4 #07 Smoked Atelier) */
export const FloatingSubViewWindow: React.FC<{ studio: ResolvedStudio }> = ({ studio }) => {
  const t = studio.theme.tokens;
  return (
    <div
      style={{
        position: 'absolute',
        left: 112,
        top: 230,
        width: 248,
        background: t['--ui-bg-floating'],
        border: `1px solid ${t['--ui-border-default']}`,
        borderRadius: `${studio.radiusLgPx}px`,
        boxShadow: t['--ui-shadow-popover'],
        overflow: 'hidden',
        zIndex: 25,
        fontFamily: studio.fontSans,
      }}
    >
      <div
        style={{
          height: 26,
          padding: '0 9px',
          background: t['--ui-bg-header'],
          borderBottom: `1px solid ${t['--ui-border-subtle']}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 10.5,
          fontWeight: 600,
          color: t['--ui-text-primary'],
        }}
      >
        <span>SubView · Value Reference</span>
        <X size={11} color={t['--ui-icon-muted']} />
      </div>
      <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div
          style={{
            height: 204,
            borderRadius: `${studio.radiusSmPx}px`,
            overflow: 'hidden',
            border: `1px solid ${t['--ui-border-default']}`,
            background: '#050505',
            position: 'relative',
          }}
        >
          <img
            src={MERI_THUMB_URL}
            alt=""
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              transform: 'scale(1.38)',
              filter: 'grayscale(1) contrast(1.12)',
            }}
          />
          <span
            className="font-mono-ui"
            style={{
              position: 'absolute',
              bottom: 6,
              right: 6,
              padding: '2px 5px',
              background: 'rgba(10,10,14,0.8)',
              color: t['--ui-accent'],
              fontSize: 8.5,
              borderRadius: 3,
            }}
          >
            VALUE LOCK · 140%
          </span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, color: t['--ui-text-muted'] }}>
          <span>Eyedropper Auto</span>
          <span className="font-mono-ui">1 / 3 Refs</span>
        </div>
      </div>
    </div>
  );
};

/** Detached Floating Color Card (Act 4 #07 Smoked Atelier) */
export const FloatingColorWindow: React.FC<{ studio: ResolvedStudio }> = ({ studio }) => {
  const t = studio.theme.tokens;
  return (
    <div
      style={{
        position: 'absolute',
        right: 112,
        top: 230,
        width: 232,
        background: t['--ui-bg-floating'],
        border: `1px solid ${t['--ui-border-default']}`,
        borderRadius: `${studio.radiusLgPx}px`,
        boxShadow: t['--ui-shadow-popover'],
        overflow: 'hidden',
        zIndex: 25,
        fontFamily: studio.fontSans,
      }}
    >
      <div
        style={{
          height: 26,
          padding: '0 9px',
          background: t['--ui-bg-header'],
          borderBottom: `1px solid ${t['--ui-border-subtle']}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 10.5,
          fontWeight: 600,
          color: t['--ui-text-primary'],
        }}
      >
        <span>Color Palette · Floating</span>
        <X size={11} color={t['--ui-icon-muted']} />
      </div>
      <div style={{ padding: 12, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
        <ColorWheelWidget studio={studio} size={162} />
        <div style={{ width: '100%', display: 'flex', gap: 4 }}>
          {['#B88ED1', '#D9A255', '#E47261', '#7BB583', '#5EA1DF', '#EDE6D9'].map((hex) => (
            <div
              key={hex}
              style={{
                flex: 1,
                height: 16,
                borderRadius: 3,
                background: hex,
                border: `1px solid ${t['--ui-border-default']}`,
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

/** Horizontal Bottom Dock: Color Swatch Sets + Layer / Animation Timeline Strip */
export const BottomDockStrip: React.FC<{ studio: ResolvedStudio; height?: number }> = ({
  studio,
  height = 122,
}) => {
  const t = studio.theme.tokens;
  const swatchSets = [
    '#151311', '#2B2219', '#4A3625', '#6E4C31', '#956940', '#BA8B57', '#D9B17B', '#EDE0C7',
    '#3B1E1B', '#6A2D25', '#964336', '#BA624F', '#C78A75', '#444A34', '#6E744F', '#9CA17A',
    '#1A222B', '#2F465E', '#4F7191', '#7A9BB8', '#B8C8D4', '#262328', '#524B59', '#998AA3',
  ];

  const tracks = [
    { name: 'Ribbon Highlights', cells: [1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 0] },
    { name: 'meri_portrait', cells: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], active: true },
    { name: 'Oil Underpaint', cells: [1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0] },
  ];

  return (
    <div
      style={{
        height,
        display: 'flex',
        gap: studio.panelGapPx,
        flexShrink: 0,
      }}
    >
      {/* Left Cell: Curated Color Swatch Sets */}
      <PanelChrome
        studio={studio}
        tabs={[
          { label: 'Color Sets', active: true },
          { label: 'Oil Earths', active: false },
          { label: 'History', active: false },
        ]}
        style={{ flex: 0.44 }}
      >
        <div
          style={{
            padding: 8,
            display: 'grid',
            gridTemplateColumns: 'repeat(12, 1fr)',
            gap: 4,
            flex: 1,
            alignContent: 'center',
          }}
        >
          {swatchSets.map((hex, i) => (
            <div
              key={hex}
              style={{
                height: 24,
                borderRadius: `${studio.radiusSmPx}px`,
                background: hex,
                border:
                  i === 6
                    ? `2px solid ${t['--ui-accent']}`
                    : `1px solid ${t['--ui-border-default']}`,
                boxShadow: i === 6 ? `0 0 0 1px ${t['--ui-bg-panel']}` : 'none',
              }}
            />
          ))}
        </div>
      </PanelChrome>

      {/* Right Cell: Animation & Layer Timeline Strip */}
      <PanelChrome
        studio={studio}
        tabs={[
          { label: 'Timeline · 24fps', active: true },
          { label: 'Cel Exposure', active: false },
        ]}
        rightSlot={
          <span className="font-mono-ui" style={{ fontSize: 9.5, color: t['--ui-accent'], fontWeight: 600 }}>
            F 012 / 024
          </span>
        }
        style={{ flex: 0.56 }}
      >
        <div style={{ padding: '5px 8px', display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
          {/* Ruler */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ width: 112, fontSize: 9, color: t['--ui-text-muted'] }}>TRACK</div>
            <div
              className="font-mono-ui"
              style={{
                flex: 1,
                display: 'grid',
                gridTemplateColumns: 'repeat(12, 1fr)',
                fontSize: 8.5,
                color: t['--ui-text-muted'],
              }}
            >
              {['01', '03', '05', '07', '09', '11', '13', '15', '17', '19', '21', '23'].map((f, idx) => (
                <span
                  key={f}
                  style={{
                    color: idx === 5 ? t['--ui-accent'] : t['--ui-text-muted'],
                    fontWeight: idx === 5 ? 700 : 400,
                  }}
                >
                  {f}
                </span>
              ))}
            </div>
          </div>

          {/* Tracks */}
          <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 3, flex: 1 }}>
            {tracks.map((tr) => (
              <div key={tr.name} style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}>
                <div
                  style={{
                    width: 112,
                    fontSize: 10,
                    fontWeight: tr.active ? 600 : 400,
                    color: tr.active ? t['--ui-text-primary'] : t['--ui-text-secondary'],
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {tr.name}
                </div>
                <div
                  style={{
                    flex: 1,
                    display: 'grid',
                    gridTemplateColumns: 'repeat(12, 1fr)',
                    gap: 2,
                    height: 16,
                  }}
                >
                  {tr.cells.map((filled, idx) => (
                    <div
                      key={idx}
                      style={{
                        borderRadius: `${Math.min(3, studio.radiusSmPx)}px`,
                        background: filled
                          ? tr.active
                            ? t['--ui-accent-subtle']
                            : t['--ui-bg-control']
                          : t['--ui-bg-input'],
                        border: `1px solid ${filled && tr.active ? t['--ui-accent-border'] : t['--ui-border-subtle']}`,
                      }}
                    />
                  ))}
                </div>
              </div>
            ))}
            {/* Vertical Playhead */}
            <div
              style={{
                position: 'absolute',
                top: -2,
                bottom: 0,
                left: 'calc(120px + (100% - 120px) * 0.458)',
                width: 1.5,
                background: t['--ui-accent'],
                pointerEvents: 'none',
              }}
            />
          </div>
        </div>
      </PanelChrome>
    </div>
  );
};

/** Focus Mode: Atelier HUD (Act 2 #01 & Act 4 #04) — Zero sidebars, zero header, pure floating micro-HUDs */
export const FocusHudOverlay: React.FC<{
  studio: ResolvedStudio;
  enterProgress: number; // 0 = retracted off-edges, 1 = settled
}> = ({ studio, enterProgress }) => {
  const t = studio.theme.tokens;
  const sw = studio.spec.appearance.iconStrokeWidth;
  const inv = 1 - enterProgress;

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 30, fontFamily: studio.fontSans }}>
      {/* Top-Right Exit Focus Chip + Floating Color Wheel Card */}
      <div
        style={{
          position: 'absolute',
          top: 22,
          right: 22,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          gap: 8,
          transform: `translate3d(${inv * 64}px, ${-inv * 20}px, 0)`,
          opacity: enterProgress,
        }}
      >
        <div
          style={{
            padding: '5px 11px',
            borderRadius: 99,
            background: t['--ui-bg-floating'],
            border: `1px solid ${t['--ui-border-default']}`,
            color: t['--ui-text-secondary'],
            fontSize: 10.5,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            boxShadow: t['--ui-shadow-floating'],
          }}
        >
          <Eye size={12} strokeWidth={sw} color={t['--ui-accent']} />
          <span style={{ color: t['--ui-text-primary'], fontWeight: 500 }}>Exit Focus</span>
          <span className="font-mono-ui" style={{ fontSize: 9.5, color: t['--ui-text-muted'] }}>
            (Tab)
          </span>
        </div>

        <div
          style={{
            width: 222,
            background: t['--ui-bg-floating'],
            border: `1px solid ${t['--ui-border-default']}`,
            borderRadius: `${studio.radiusLgPx}px`,
            boxShadow: t['--ui-shadow-popover'],
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              height: 26,
              padding: '0 9px',
              borderBottom: `1px solid ${t['--ui-border-subtle']}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 10.5,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <div
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: 3,
                  background: studio.spec.activeColorHex,
                  border: `1px solid ${t['--ui-border-strong']}`,
                }}
              />
              <span className="font-mono-ui" style={{ color: t['--ui-text-primary'], fontWeight: 600 }}>
                {studio.spec.activeColorHex.toUpperCase()}
              </span>
            </div>
            <X size={11} color={t['--ui-icon-muted']} />
          </div>
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <ColorWheelWidget studio={studio} size={166} />
            <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: 4 }}>
                <div style={{ width: 15, height: 15, borderRadius: 3, background: studio.spec.activeColorHex }} />
                <div style={{ width: 15, height: 15, borderRadius: 3, background: '#f4f0e8' }} />
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                {['#D9A255', '#8C593B', '#5EA1DF', '#E47261', '#7BB583'].map((hex) => (
                  <div key={hex} style={{ width: 12, height: 12, borderRadius: 3, background: hex }} />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Optional Floating 3D Color Sphere (Act 4 #04 Nocturne Ochre) */}
      {studio.spec.showFloatingSphere && (
        <div
          style={{
            position: 'absolute',
            left: 22,
            top: 22,
            transform: `translate3d(${-inv * 64}px, ${-inv * 20}px, 0)`,
            opacity: enterProgress,
          }}
        >
          <FloatingSphereWindow studio={studio} left={0} top={0} />
        </div>
      )}

      {/* Bottom-Left Compact Brush Sliders HUD */}
      <div
        style={{
          position: 'absolute',
          left: 22,
          bottom: 22,
          width: 224,
          background: t['--ui-bg-floating'],
          border: `1px solid ${t['--ui-border-default']}`,
          borderRadius: `${studio.radiusLgPx}px`,
          boxShadow: t['--ui-shadow-popover'],
          overflow: 'hidden',
          transform: `translate3d(${-inv * 64}px, ${inv * 28}px, 0)`,
          opacity: enterProgress,
        }}
      >
        <div
          style={{
            height: 26,
            padding: '0 9px',
            borderBottom: `1px solid ${t['--ui-border-subtle']}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 10.5,
            fontWeight: 600,
            color: t['--ui-text-secondary'],
          }}
        >
          <span>Loaded Impasto Oil</span>
          <ChevronDown size={11} color={t['--ui-icon-muted']} />
        </div>
        <div style={{ padding: 9, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <ScrubOrTrackSlider studio={studio} label="Size" valueText="42px" percent={56} compact />
          <ScrubOrTrackSlider studio={studio} label="Opacity" valueText="100%" percent={100} checker compact />
          <ScrubOrTrackSlider studio={studio} label="Flow / Ink" valueText="96%" percent={96} compact />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4, marginTop: 2 }}>
            {[
              { icon: Undo2, active: false },
              { icon: Redo2, active: false },
              { icon: Paintbrush, active: true },
              { icon: Eraser, active: false },
            ].map((b, idx) => {
              const Icon = b.icon;
              return (
                <div
                  key={idx}
                  style={{
                    height: 26,
                    borderRadius: `${studio.radiusSmPx}px`,
                    background: b.active ? t['--ui-accent-subtle'] : t['--ui-bg-control'],
                    border: `1px solid ${b.active ? t['--ui-accent-border'] : t['--ui-border-subtle']}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: b.active ? t['--ui-accent'] : t['--ui-icon-default'],
                  }}
                >
                  <Icon size={13} strokeWidth={sw} />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom-Center Quick Action Dock Pill */}
      <div
        style={{
          position: 'absolute',
          left: '50%',
          bottom: 22,
          transform: `translate3d(-50%, ${inv * 46}px, 0)`,
          opacity: enterProgress,
          height: 38,
          padding: '0 12px',
          borderRadius: 99,
          background: t['--ui-bg-floating'],
          border: `1px solid ${t['--ui-border-default']}`,
          boxShadow: t['--ui-shadow-popover'],
          display: 'flex',
          alignItems: 'center',
          gap: 11,
          color: t['--ui-icon-default'],
        }}
      >
        <Pipette size={14} strokeWidth={sw} />
        <SquareDashed size={14} strokeWidth={sw} />
        <FlipHorizontal size={14} strokeWidth={sw} />
        <Contrast size={14} strokeWidth={sw} color={t['--ui-accent']} />
        <Plus size={14} strokeWidth={sw} />
        <RotateCcw size={13} strokeWidth={sw} />
        <Maximize2 size={13} strokeWidth={sw} />
      </div>
    </div>
  );
};

/** Authentic Appearance Studio Drawer for Act 3 Live Engine Beat */
export const AppearanceStudioDrawerPanel: React.FC<{
  studio: ResolvedStudio;
  activeTab: 'surface' | 'chrome';
  warmth: number;
  chromeStyle: ChromeStyle;
  cornerRadius: CornerRadiusPreset;
  activeAccent: BuiltInAccentPigmentId;
}> = ({ studio, activeTab, warmth, chromeStyle, cornerRadius, activeAccent }) => {
  const t = studio.theme.tokens;
  const sw = studio.spec.appearance.iconStrokeWidth;
  const warmthPct = ((warmth + 100) / 200) * 100;
  const warmthLabel =
    warmth < -12 ? `Cool ${Math.round(warmth)}` : warmth > 12 ? `Warm +${Math.round(warmth)}` : 'Neutral 0';
  const contrastRatio = studio.theme.contrast.primaryOnPanel.toFixed(1);

  const presetNames: Record<BuiltInLookPresetId, string> = {
    'graphite-atelier': 'Graphite Atelier',
    'obsidian-oled': 'Obsidian OLED',
    'studio-neutral-18': 'Studio Neutral 18%',
    'warm-paper-light': 'Warm Paper Light',
    'daylight-crisp': 'Daylight Crisp',
    'sumi-sepia': 'Sumi Sepia',
  };

  return (
    <aside
      style={{
        width: 344,
        height: '100%',
        background: t['--ui-bg-panel'],
        borderLeft: `1px solid ${t['--ui-border-default']}`,
        borderRadius: studio.spec.appearance.chromeStyle === 'islands' ? `${studio.radiusLgPx}px` : 0,
        boxShadow: studio.isDark ? '-10px 0 32px rgba(0,0,0,0.42)' : '-8px 0 24px rgba(0,0,0,0.12)',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: studio.fontSans,
        color: t['--ui-text-primary'],
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      {/* Header */}
      <div
        style={{
          height: 38,
          padding: '0 12px',
          background: t['--ui-bg-header'],
          borderBottom: `1px solid ${t['--ui-border-subtle']}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, fontWeight: 600 }}>
          <Palette size={14} strokeWidth={sw} color={t['--ui-accent']} />
          <span>Appearance Studio</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              padding: '3px 8px',
              borderRadius: `${studio.radiusSmPx}px`,
              background: t['--ui-bg-control'],
              border: `1px solid ${t['--ui-border-default']}`,
              fontSize: 10,
              color: t['--ui-text-secondary'],
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Eye size={11} />
            Compare
          </span>
          <X size={13} color={t['--ui-icon-muted']} />
        </div>
      </div>

      {/* 2x3 Curated Look Preset Miniatures */}
      <div style={{ padding: '12px 12px 10px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
          {BUILT_IN_LOOK_PRESET_IDS.map((pid) => {
            const preview = resolveAppearanceTokens(createAppearanceFromPreset(pid, { accent: activeAccent }));
            const active = warmth > 36 ? pid === 'sumi-sepia' : pid === 'graphite-atelier';
            return (
              <div
                key={pid}
                style={{
                  borderRadius: `${studio.radiusMdPx}px`,
                  border: `1px solid ${active ? t['--ui-accent'] : t['--ui-border-default']}`,
                  background: t['--ui-bg-input'],
                  padding: 4,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div
                  style={{
                    height: 30,
                    borderRadius: `${Math.max(1, studio.radiusSmPx - 1)}px`,
                    background: preview.tokens['--ui-canvas-matte'],
                    border: `1px solid ${preview.tokens['--ui-border-default']}`,
                    display: 'flex',
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ width: 12, background: preview.tokens['--ui-bg-panel'], borderRight: `1px solid ${preview.tokens['--ui-border-subtle']}` }} />
                  <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <div style={{ width: 18, height: 13, background: '#111111', border: `1px solid ${preview.tokens['--ui-accent']}` }} />
                  </div>
                  <div style={{ width: 14, background: preview.tokens['--ui-bg-panel'], borderLeft: `1px solid ${preview.tokens['--ui-border-subtle']}` }} />
                </div>
                <div
                  style={{
                    fontSize: 8.8,
                    color: active ? t['--ui-text-primary'] : t['--ui-text-secondary'],
                    fontWeight: active ? 600 : 400,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>{presetNames[pid]}</span>
                  {active && <Check size={9} color={t['--ui-accent']} />}
                </div>
              </div>
            );
          })}
        </div>

        {/* Mix / Undo / Reset */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
          {[
            { label: 'Mix', icon: Shuffle },
            { label: 'Undo', icon: Undo2 },
            { label: 'Reset', icon: RotateCcw },
          ].map((btn) => {
            const Icon = btn.icon;
            return (
              <div
                key={btn.label}
                style={{
                  height: 26,
                  borderRadius: `${studio.radiusSmPx}px`,
                  background: t['--ui-bg-control'],
                  border: `1px solid ${t['--ui-border-subtle']}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                  fontSize: 10.5,
                  color: t['--ui-text-secondary'],
                }}
              >
                <Icon size={11} strokeWidth={sw} />
                <span>{btn.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Axis Hairline Tabs */}
      <div
        style={{
          display: 'flex',
          padding: '0 12px',
          gap: 14,
          borderBottom: `1px solid ${t['--ui-border-default']}`,
          fontSize: 11,
        }}
      >
        {[
          { id: 'surface', label: 'Surface' },
          { id: 'chrome', label: 'Chrome' },
          { id: 'density', label: 'Density' },
          { id: 'controls', label: 'Controls' },
          { id: 'workspace', label: 'Workspace' },
        ].map((tab) => {
          const isAct = tab.id === activeTab;
          return (
            <div
              key={tab.id}
              style={{
                paddingBottom: 7,
                fontWeight: isAct ? 600 : 400,
                color: isAct ? t['--ui-text-primary'] : t['--ui-text-muted'],
                borderBottom: isAct ? `2px solid ${t['--ui-accent']}` : '2px solid transparent',
              }}
            >
              {tab.label}
            </div>
          );
        })}
      </div>

      {/* Live Engine Controls */}
      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 14, flex: 1 }}>
        {/* Surface Dials */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <ScrubOrTrackSlider studio={studio} label="Surface Brightness" valueText="0" percent={50} />
          <ScrubOrTrackSlider studio={studio} label="Contrast & Seams" valueText="104%" percent={58} />
          <div>
            <ScrubOrTrackSlider
              studio={studio}
              label="Surface Warmth"
              valueText={warmthLabel}
              percent={warmthPct}
            />
            <div
              className="font-mono-ui"
              style={{
                marginTop: 4,
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 9.5,
                color: t['--ui-text-muted'],
              }}
            >
              <span>Cool Slate -45</span>
              <span style={{ color: t['--ui-accent'], fontWeight: 600 }}>OKLCH LIVE</span>
              <span>Warm Sumi +60</span>
            </div>
          </div>
        </div>

        {/* Chrome & Corner Geometry Live Controls */}
        <div
          style={{
            padding: 10,
            borderRadius: `${studio.radiusMdPx}px`,
            background: t['--ui-bg-input'],
            border: `1px solid ${activeTab === 'chrome' ? t['--ui-accent-border'] : t['--ui-border-subtle']}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 10.5,
                color: t['--ui-text-secondary'],
                marginBottom: 5,
              }}
            >
              <span>Chrome Architecture</span>
              <span className="font-mono-ui" style={{ fontSize: 9.5, color: t['--ui-accent'] }}>
                {chromeStyle.toUpperCase()} · {Math.round(studio.panelGapPx)}px gap
              </span>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 3,
                padding: 2,
                background: t['--ui-bg-void'],
                borderRadius: `${studio.radiusSmPx}px`,
              }}
            >
              {(['flat', 'hairline', 'islands'] as const).map((cs) => {
                const act = cs === chromeStyle;
                return (
                  <div
                    key={cs}
                    style={{
                      height: 24,
                      borderRadius: `${Math.max(1, studio.radiusSmPx - 1)}px`,
                      background: act ? t['--ui-accent-subtle'] : 'transparent',
                      border: act ? `1px solid ${t['--ui-accent-border']}` : '1px solid transparent',
                      color: act ? t['--ui-text-primary'] : t['--ui-text-muted'],
                      fontSize: 10.5,
                      fontWeight: act ? 600 : 400,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      textTransform: 'capitalize',
                    }}
                  >
                    {cs}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 10.5,
                color: t['--ui-text-secondary'],
                marginBottom: 5,
              }}
            >
              <span>Corner Geometry</span>
              <span className="font-mono-ui" style={{ fontSize: 9.5, color: t['--ui-accent'] }}>
                {cornerRadius.toUpperCase()} · {Math.round(studio.radiusLgPx)}px
              </span>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 3,
                padding: 2,
                background: t['--ui-bg-void'],
                borderRadius: `${studio.radiusSmPx}px`,
              }}
            >
              {(['sharp', 'machined', 'soft'] as const).map((cr) => {
                const act = cr === cornerRadius;
                return (
                  <div
                    key={cr}
                    style={{
                      height: 24,
                      borderRadius: `${Math.max(1, studio.radiusSmPx - 1)}px`,
                      background: act ? t['--ui-accent-subtle'] : 'transparent',
                      border: act ? `1px solid ${t['--ui-accent-border']}` : '1px solid transparent',
                      color: act ? t['--ui-text-primary'] : t['--ui-text-muted'],
                      fontSize: 10.5,
                      fontWeight: act ? 600 : 400,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      textTransform: 'capitalize',
                    }}
                  >
                    {cr}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Mineral Accent Pigments */}
        <div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 10.5,
              marginBottom: 7,
            }}
          >
            <span style={{ color: t['--ui-text-secondary'] }}>Accent Pigment</span>
            <span style={{ color: t['--ui-text-primary'], fontWeight: 600 }}>
              {ACCENT_PIGMENTS[activeAccent].label}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            {BUILT_IN_ACCENT_PIGMENT_IDS.map((pid) => {
              const p = ACCENT_PIGMENTS[pid];
              const hex = oklchToHex(p.dark.l, p.dark.c, p.dark.h);
              const act = pid === activeAccent;
              return (
                <div
                  key={pid}
                  style={{
                    flex: 1,
                    height: 32,
                    borderRadius: `${studio.radiusSmPx}px`,
                    background: act ? t['--ui-accent-subtle'] : t['--ui-bg-input'],
                    border: `1.5px solid ${act ? t['--ui-accent'] : t['--ui-border-subtle']}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <div
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: '50%',
                      background: hex,
                      boxShadow: act ? `0 0 0 2px ${t['--ui-bg-panel']}, 0 0 0 3.5px ${hex}` : 'none',
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>

        {/* Canvas Surround (Matte) */}
        <div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 10.5,
              marginBottom: 6,
            }}
          >
            <span style={{ color: t['--ui-text-secondary'] }}>Canvas Surround (Matte)</span>
            <span className="font-mono-ui" style={{ fontSize: 10, color: t['--ui-text-muted'] }}>
              {t['--ui-canvas-matte']}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 3 }}>
            {['Linked', 'Dark', 'Mid 18%', 'Light', 'Custom'].map((lbl, idx) => (
              <div
                key={lbl}
                style={{
                  height: 24,
                  borderRadius: `${studio.radiusSmPx}px`,
                  background: idx === 0 ? t['--ui-bg-control-active'] : t['--ui-bg-input'],
                  border: `1px solid ${idx === 0 ? t['--ui-border-strong'] : t['--ui-border-subtle']}`,
                  color: idx === 0 ? t['--ui-text-primary'] : t['--ui-text-muted'],
                  fontSize: 9.5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {lbl}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Live WCAG Contrast Audit Bar */}
      <div
        style={{
          height: 32,
          padding: '0 12px',
          borderTop: `1px solid ${t['--ui-border-subtle']}`,
          background: t['--ui-bg-header'],
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 10,
        }}
      >
        <span style={{ color: t['--ui-text-muted'] }}>OKLCH · .inktheme / .inkworkspace</span>
        <span
          className="font-mono-ui"
          style={{
            color: t['--ui-success'],
            fontWeight: 700,
            letterSpacing: '0.03em',
          }}
        >
          WCAG {contrastRatio}:1 AAA
        </span>
      </div>
    </aside>
  );
};
