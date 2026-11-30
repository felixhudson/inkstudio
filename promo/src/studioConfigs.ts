import {
  AppearanceConfig,
  BuiltInAccentPigmentId,
  BuiltInLookPresetId,
  ChromeStyle,
  CornerRadiusPreset,
  DensityPreset,
  FontProfile,
  IconStrokeWidth,
  LayerThumbSize,
  SliderStyle,
  BrushListStyle,
  createAppearanceFromPreset,
} from '@ink/types/appearance';
import { ResolvedAppearanceTheme, resolveAppearanceTokens } from '@ink/utils/themeEngine';

export type LayoutArchetype =
  | 'pure-canvas'
  | 'focus-hud'
  | 'default-illustration'
  | 'photoshop-islands'
  | 'manga-cockpit'
  | 'left-handed-sumi'
  | 'minimalist-tablet'
  | 'appearance-studio'
  | 'bottom-flat-celadon'
  | 'detached-floating'
  | 'mirrored-drafting'
  | 'printmaker-cockpit';

export interface StudioSpec {
  id: string;
  indexTag: string;
  name: string;
  metaTag: string;
  workspaceLabel: string;
  layout: LayoutArchetype;
  appearance: AppearanceConfig;
  mirrored?: boolean;
  showTopMenuBar: boolean;
  showToolOptionsBar?: boolean;
  showDocTabBar?: boolean;
  showStatusBar: boolean;
  navigatorMode?: 'color' | 'split' | 'bw';
  activeColorHex: string;
  showFloatingSphere?: boolean;
  showFloatingFavorites?: boolean;
  showFloatingSubView?: boolean;
  showFloatingColorCard?: boolean;
  showBottomDock?: boolean;
  mangaScreentone?: boolean;
  seamlessVoid?: boolean;
  /** Optional continuous overrides for live Act 3 animation */
  overridePanelGapPx?: number;
  overrideRadiusMdPx?: number;
  overrideRadiusLgPx?: number;
}

export interface ResolvedStudio {
  spec: StudioSpec;
  theme: ResolvedAppearanceTheme;
  isDark: boolean;
  panelGapPx: number;
  radiusSmPx: number;
  radiusMdPx: number;
  radiusLgPx: number;
  fontSans: string;
  fontMono: string;
}

function makeAppearance(
  preset: BuiltInLookPresetId,
  overrides: Partial<AppearanceConfig>
): AppearanceConfig {
  return createAppearanceFromPreset(preset, overrides);
}

export function resolveStudio(spec: StudioSpec): ResolvedStudio {
  const theme = resolveAppearanceTokens(spec.appearance);
  const isDark = theme.colorScheme === 'dark';

  const radiusMap: Record<CornerRadiusPreset, { sm: number; md: number; lg: number }> = {
    sharp: { sm: 1, md: 2, lg: 3 },
    machined: { sm: 4, md: 5, lg: 8 },
    soft: { sm: 6, md: 10, lg: 13 },
  };
  const baseRadii = radiusMap[spec.appearance.cornerRadius];

  const gapMap: Record<ChromeStyle, number> = {
    flat: 0,
    hairline: 1,
    islands: spec.appearance.density === 'comfortable' ? 10 : spec.appearance.density === 'compact' ? 6 : 8,
  };

  const fontSansMap: Record<FontProfile, string> = {
    system: "'DM Sans', 'Segoe UI', -apple-system, sans-serif",
    humanist: "'DM Sans', 'Segoe UI Variable', sans-serif",
    technical: "'Bahnschrift', 'DM Sans', 'Segoe UI', sans-serif",
  };

  return {
    spec,
    theme,
    isDark,
    panelGapPx: spec.overridePanelGapPx ?? gapMap[spec.appearance.chromeStyle],
    radiusSmPx: spec.overrideRadiusMdPx !== undefined ? Math.max(1, spec.overrideRadiusMdPx * 0.55) : baseRadii.sm,
    radiusMdPx: spec.overrideRadiusMdPx ?? baseRadii.md,
    radiusLgPx: spec.overrideRadiusLgPx ?? baseRadii.lg,
    fontSans: fontSansMap[spec.appearance.fontProfile],
    fontMono: "'JetBrains Mono', 'Cascadia Mono', Consolas, ui-monospace, monospace",
  };
}

// ============================================================================
// ACT 1 & ACT 2 STUDIOS (Pure Canvas + 6 Radical Full-Workspace Transformations)
// ============================================================================

export const STUDIO_PURE_CANVAS: StudioSpec = {
  id: 'pure-canvas',
  indexTag: '00',
  name: 'Pure Canvas Mode',
  metaTag: 'OBSIDIAN OLED · ZERO CHROME',
  workspaceLabel: 'Pure Canvas',
  layout: 'pure-canvas',
  appearance: makeAppearance('obsidian-oled', {
    accent: 'neutral',
    chromeStyle: 'flat',
    cornerRadius: 'soft',
    canvasMatteMode: 'custom',
    canvasMatteCustomHex: '#020202',
    tokenOverrides: {
      '--ui-canvas-matte': '#020202',
      '--ui-bg-void': '#020202',
      '--ui-bg-panel': '#111111',
    },
  }),
  showTopMenuBar: false,
  showDocTabBar: false,
  showStatusBar: false,
  activeColorHex: '#C89B62',
  seamlessVoid: true,
};

export const STUDIO_FOCUS_HUD: StudioSpec = {
  id: 'focus-hud',
  indexTag: '01',
  name: 'Focus Mode · Atelier HUD',
  metaTag: 'OBSIDIAN OLED · YELLOW OCHRE · FLOATING HUD',
  workspaceLabel: 'Focus Atelier',
  layout: 'focus-hud',
  appearance: makeAppearance('obsidian-oled', {
    accent: 'ochre',
    chromeStyle: 'islands',
    cornerRadius: 'soft',
    floatingOpacity: 0.9,
    density: 'balanced',
    canvasMatteMode: 'custom',
    canvasMatteCustomHex: '#020202',
    tokenOverrides: {
      '--ui-canvas-matte': '#020202',
      '--ui-bg-void': '#020202',
      '--ui-bg-panel': '#111111',
      '--ui-bg-elevated': '#161513',
      '--ui-accent': '#d9a255',
    },
  }),
  showTopMenuBar: false,
  showDocTabBar: false,
  showStatusBar: false,
  activeColorHex: '#C89B62',
  seamlessVoid: true,
};

export const STUDIO_DEFAULT_ILLUSTRATION: StudioSpec = {
  id: 'default-illustration',
  indexTag: '02',
  name: 'Atelier Default Illustration',
  metaTag: 'GRAPHITE ATELIER · HAIRLINE 1PX · MACHINED',
  workspaceLabel: 'Default Illustration',
  layout: 'default-illustration',
  appearance: makeAppearance('graphite-atelier', {
    accent: 'neutral',
    chromeStyle: 'hairline',
    cornerRadius: 'machined',
    density: 'balanced',
    fontProfile: 'system',
    sliderStyle: 'scrubber',
    brushListStyle: 'stroke',
    iconStrokeWidth: 1.5,
    tokenOverrides: {
      '--ui-bg-panel': '#202020',
      '--ui-canvas-matte': '#161616',
      '--ui-accent': '#e5e5e5',
    },
  }),
  showTopMenuBar: true,
  showDocTabBar: true,
  showStatusBar: true,
  navigatorMode: 'color',
  activeColorHex: '#C89E6E',
};

export const STUDIO_PHOTOSHOP_PAPER: StudioSpec = {
  id: 'photoshop-paper',
  indexTag: '03',
  name: 'Photoshop Studio · Warm Paper Islands',
  metaTag: 'WARM PAPER LIGHT · MATCHA CELADON · SOFT ISLANDS',
  workspaceLabel: 'Photoshop Studio',
  layout: 'photoshop-islands',
  appearance: makeAppearance('warm-paper-light', {
    accent: 'matcha',
    chromeStyle: 'islands',
    cornerRadius: 'soft',
    density: 'comfortable',
    fontProfile: 'humanist',
    sliderStyle: 'scrubber',
    brushListStyle: 'stroke',
    iconStrokeWidth: 1.5,
    tokenOverrides: {
      '--ui-bg-panel': '#e6e2dd',
      '--ui-bg-header': '#ded9d3',
      '--ui-bg-void': '#cdcac5',
      '--ui-canvas-matte': '#cdcac5',
      '--ui-accent': '#296a37',
    },
  }),
  showTopMenuBar: true,
  showToolOptionsBar: true,
  showDocTabBar: true,
  showStatusBar: true,
  navigatorMode: 'color',
  activeColorHex: '#5F8F64',
};

export const STUDIO_MANGA_COCKPIT: StudioSpec = {
  id: 'manga-cockpit',
  indexTag: '04',
  name: 'Manga & Value-Calibration Cockpit',
  metaTag: 'STUDIO NEUTRAL 18% · VERMILION SEAL · SHARP FLAT · COMPACT',
  workspaceLabel: 'Manga Studio',
  layout: 'manga-cockpit',
  appearance: makeAppearance('studio-neutral-18', {
    accent: 'vermilion',
    chromeStyle: 'flat',
    cornerRadius: 'sharp',
    density: 'compact',
    fontProfile: 'technical',
    sliderStyle: 'track',
    brushListStyle: 'grid',
    iconStrokeWidth: 1.25,
    borderCrispness: 65,
    tokenOverrides: {
      '--ui-bg-panel': '#494949',
      '--ui-bg-header': '#414141',
      '--ui-bg-void': '#3b3b3b',
      '--ui-canvas-matte': '#595959',
      '--ui-accent': '#e47261',
    },
  }),
  showTopMenuBar: true,
  showDocTabBar: true,
  showStatusBar: true,
  navigatorMode: 'split',
  activeColorHex: '#E47261',
  mangaScreentone: true,
};

export const STUDIO_LEFT_HANDED_SUMI: StudioSpec = {
  id: 'left-handed-sumi',
  indexTag: '05',
  name: 'Left-Handed Sumi Atelier + 3D Sphere',
  metaTag: 'SUMI SEPIA · YELLOW OCHRE · MIRRORED · 3D COLOR SPHERE',
  workspaceLabel: 'Sumi Atelier (Left)',
  layout: 'left-handed-sumi',
  mirrored: true,
  appearance: makeAppearance('sumi-sepia', {
    accent: 'ochre',
    chromeStyle: 'islands',
    cornerRadius: 'machined',
    density: 'balanced',
    fontProfile: 'system',
    sliderStyle: 'scrubber',
    brushListStyle: 'stroke',
    iconStrokeWidth: 1.5,
    tokenOverrides: {
      '--ui-bg-panel': '#231e1a',
      '--ui-bg-header': '#1d1915',
      '--ui-bg-void': '#17130f',
      '--ui-canvas-matte': '#17130f',
      '--ui-accent': '#d9a255',
    },
  }),
  showTopMenuBar: true,
  showDocTabBar: true,
  showStatusBar: true,
  navigatorMode: 'color',
  activeColorHex: '#D9A255',
  showFloatingSphere: true,
  showFloatingFavorites: true,
};

export const STUDIO_MINIMALIST_TABLET: StudioSpec = {
  id: 'minimalist-tablet',
  indexTag: '06',
  name: 'Minimalist Tablet + Bottom Dock',
  metaTag: 'DAYLIGHT CRISP · PRUSSIAN BLUE · SOFT 12PX · BOLD 1.85PX ICONS',
  workspaceLabel: 'Minimalist Tablet',
  layout: 'minimalist-tablet',
  appearance: makeAppearance('daylight-crisp', {
    accent: 'prussian',
    chromeStyle: 'islands',
    cornerRadius: 'soft',
    density: 'comfortable',
    fontProfile: 'humanist',
    sliderStyle: 'scrubber',
    iconStrokeWidth: 1.85,
    tokenOverrides: {
      '--ui-bg-panel': '#eaebec',
      '--ui-bg-header': '#e2e4e6',
      '--ui-bg-void': '#d3d3d4',
      '--ui-canvas-matte': '#d3d3d4',
      '--ui-accent': '#0a5a9a',
    },
  }),
  showTopMenuBar: true,
  showDocTabBar: false,
  showStatusBar: true,
  showBottomDock: true,
  activeColorHex: '#0A5A9A',
};

// ============================================================================
// ACT 3 — LIVE ENGINE CONTINUOUS APPEARANCE STUDIO SPEC BUILDER
// ============================================================================

export function buildAct3LiveStudio(params: {
  warmth: number;
  chromeStyle: ChromeStyle;
  cornerRadius: CornerRadiusPreset;
  accent: BuiltInAccentPigmentId;
  panelGapPx: number;
  radiusMdPx: number;
  radiusLgPx: number;
}): StudioSpec {
  const accentHexMap: Record<BuiltInAccentPigmentId, string> = {
    neutral: '#e5e5e5',
    vermilion: '#e47261',
    prussian: '#5ea1df',
    matcha: '#7bb583',
    ochre: '#d9a255',
    plum: '#b88ed1',
  };
  const warmthStr = params.warmth > 0 ? `+${Math.round(params.warmth)}` : `${Math.round(params.warmth)}`;
  return {
    id: 'act3-live-engine',
    indexTag: 'OKLCH',
    name: 'Appearance Studio · Live Engine',
    metaTag: `WARMTH ${warmthStr} · ${params.chromeStyle.toUpperCase()} · ${params.cornerRadius.toUpperCase()}`,
    workspaceLabel: 'Appearance Studio',
    layout: 'appearance-studio',
    appearance: makeAppearance('graphite-atelier', {
      lookPreset: 'custom',
      baseLookPreset: 'graphite-atelier',
      surfaceWarmth: params.warmth,
      surfaceContrast: 1.04,
      accent: params.accent,
      chromeStyle: params.chromeStyle,
      cornerRadius: params.cornerRadius,
      density: 'balanced',
      fontProfile: 'system',
      sliderStyle: 'scrubber',
      brushListStyle: 'stroke',
      iconStrokeWidth: 1.5,
    }),
    showTopMenuBar: true,
    showDocTabBar: false,
    showStatusBar: true,
    activeColorHex: accentHexMap[params.accent],
    overridePanelGapPx: params.panelGapPx,
    overrideRadiusMdPx: params.radiusMdPx,
    overrideRadiusLgPx: params.radiusLgPx,
  };
}

// ============================================================================
// ACT 4 — 10 RADICAL STUDIO PERMUTATIONS (Climax Cascade)
// ============================================================================

export interface RapidBeatSpec {
  num: string;
  startSec: number;
  endSec: number;
  transition: 'cut' | 'wipe-h' | 'wipe-v' | 'wipe-diag';
  studio: StudioSpec;
}

export const ACT4_PERMUTATIONS: RapidBeatSpec[] = [
  {
    num: '01',
    startSec: 18.50,
    endSec: 19.12,
    transition: 'cut',
    studio: {
      id: 'p01-kyoto-sumi',
      indexTag: '01/10',
      name: 'Kyoto Sumi',
      metaTag: 'SUMI SEPIA · VERMILION SEAL · CLIP STUDIO DUAL-LEFT',
      workspaceLabel: 'Clip Studio',
      layout: 'default-illustration',
      appearance: makeAppearance('sumi-sepia', {
        accent: 'vermilion',
        chromeStyle: 'hairline',
        cornerRadius: 'machined',
        density: 'balanced',
        tokenOverrides: {
          '--ui-bg-panel': '#231e1a',
          '--ui-canvas-matte': '#17130f',
          '--ui-accent': '#e47261',
        },
      }),
      showTopMenuBar: true,
      showDocTabBar: true,
      showStatusBar: true,
      navigatorMode: 'color',
      activeColorHex: '#E47261',
    },
  },
  {
    num: '02',
    startSec: 19.12,
    endSec: 19.70,
    transition: 'wipe-h',
    studio: {
      id: 'p02-botanical-linen',
      indexTag: '02/10',
      name: 'Botanical Linen',
      metaTag: 'WARM PAPER · MATCHA CELADON · SOFT ISLANDS · TOP BAR',
      workspaceLabel: 'Photoshop Studio',
      layout: 'photoshop-islands',
      appearance: makeAppearance('warm-paper-light', {
        accent: 'matcha',
        chromeStyle: 'islands',
        cornerRadius: 'soft',
        density: 'comfortable',
        fontProfile: 'humanist',
        tokenOverrides: {
          '--ui-bg-panel': '#e6e2dd',
          '--ui-bg-void': '#cdcac5',
          '--ui-canvas-matte': '#cdcac5',
          '--ui-accent': '#296a37',
        },
      }),
      showTopMenuBar: true,
      showToolOptionsBar: true,
      showDocTabBar: true,
      showStatusBar: true,
      activeColorHex: '#5F8F64',
    },
  },
  {
    num: '03',
    startSec: 19.70,
    endSec: 20.24,
    transition: 'cut',
    studio: {
      id: 'p03-architect-slate',
      indexTag: '03/10',
      name: 'Architect Slate',
      metaTag: 'COOL SLATE #1C2026 · PRUSSIAN BLUE · LEFT-HANDED · TECHNICAL',
      workspaceLabel: 'Architect Mirror',
      layout: 'left-handed-sumi',
      mirrored: true,
      appearance: makeAppearance('graphite-atelier', {
        surfaceWarmth: -62,
        accent: 'prussian',
        chromeStyle: 'hairline',
        cornerRadius: 'sharp',
        density: 'compact',
        fontProfile: 'technical',
        sliderStyle: 'track',
        iconStrokeWidth: 1.25,
        tokenOverrides: {
          '--ui-bg-panel': '#1c2026',
          '--ui-bg-header': '#161a20',
          '--ui-bg-void': '#111419',
          '--ui-canvas-matte': '#13171d',
          '--ui-accent': '#5ea1df',
        },
      }),
      showTopMenuBar: true,
      showDocTabBar: true,
      showStatusBar: true,
      navigatorMode: 'color',
      activeColorHex: '#5EA1DF',
      showFloatingSphere: false,
      showFloatingFavorites: false,
    },
  },
  {
    num: '04',
    startSec: 20.24,
    endSec: 20.76,
    transition: 'cut',
    studio: {
      id: 'p04-nocturne-ochre',
      indexTag: '04/10',
      name: 'Nocturne Ochre',
      metaTag: 'OBSIDIAN OLED · YELLOW OCHRE · FOCUS HUD + 3D SPHERE',
      workspaceLabel: 'Focus Nocturne',
      layout: 'focus-hud',
      appearance: makeAppearance('obsidian-oled', {
        accent: 'ochre',
        chromeStyle: 'islands',
        cornerRadius: 'soft',
        floatingOpacity: 0.9,
        canvasMatteMode: 'custom',
        canvasMatteCustomHex: '#020202',
        tokenOverrides: {
          '--ui-canvas-matte': '#020202',
          '--ui-bg-void': '#020202',
          '--ui-bg-panel': '#111111',
          '--ui-accent': '#d9a255',
        },
      }),
      showTopMenuBar: false,
      showDocTabBar: false,
      showStatusBar: false,
      activeColorHex: '#D9A255',
      showFloatingSphere: true,
      seamlessVoid: true,
    },
  },
  {
    num: '05',
    startSec: 20.76,
    endSec: 21.26,
    transition: 'wipe-diag',
    studio: {
      id: 'p05-washi-seal',
      indexTag: '05/10',
      name: 'Washi Seal',
      metaTag: 'WARM RAG PAPER #DCD3C6 · VERMILION · MANGA TWIN-RIGHT',
      workspaceLabel: 'Washi Manga',
      layout: 'manga-cockpit',
      appearance: makeAppearance('warm-paper-light', {
        surfaceWarmth: 68,
        accent: 'vermilion',
        chromeStyle: 'hairline',
        cornerRadius: 'machined',
        density: 'compact',
        brushListStyle: 'grid',
        sliderStyle: 'track',
        tokenOverrides: {
          '--ui-bg-panel': '#dcd3c6',
          '--ui-bg-header': '#d2c8b9',
          '--ui-bg-void': '#c4b9a8',
          '--ui-canvas-matte': '#c8beaf',
          '--ui-accent': '#a32e24',
        },
      }),
      showTopMenuBar: true,
      showDocTabBar: true,
      showStatusBar: true,
      navigatorMode: 'split',
      activeColorHex: '#A32E24',
      mangaScreentone: true,
    },
  },
  {
    num: '06',
    startSec: 21.26,
    endSec: 21.74,
    transition: 'cut',
    studio: {
      id: 'p06-midnight-celadon',
      indexTag: '06/10',
      name: 'Midnight Celadon',
      metaTag: 'COOL OLED CHARCOAL · MATCHA · BORDERLESS FLAT · BOTTOM DOCK',
      workspaceLabel: 'Celadon Cinema',
      layout: 'bottom-flat-celadon',
      appearance: makeAppearance('obsidian-oled', {
        surfaceWarmth: -35,
        accent: 'matcha',
        chromeStyle: 'flat',
        cornerRadius: 'sharp',
        density: 'balanced',
        layerThumbSize: 'large',
        borderCrispness: 25,
        tokenOverrides: {
          '--ui-bg-panel': '#111615',
          '--ui-bg-header': '#0c100f',
          '--ui-bg-void': '#080b0a',
          '--ui-canvas-matte': '#0a0e0d',
          '--ui-accent': '#7bb583',
        },
      }),
      showTopMenuBar: true,
      showDocTabBar: false,
      showStatusBar: true,
      showBottomDock: true,
      activeColorHex: '#7BB583',
    },
  },
  {
    num: '07',
    startSec: 21.74,
    endSec: 22.20,
    transition: 'cut',
    studio: {
      id: 'p07-smoked-atelier',
      indexTag: '07/10',
      name: 'Smoked Atelier',
      metaTag: 'SMOKED PLUM #1D1A20 · SOFT ISLANDS · FLOATING SUBVIEW & COLOR',
      workspaceLabel: 'Floating Studio',
      layout: 'detached-floating',
      appearance: makeAppearance('graphite-atelier', {
        accent: 'plum',
        chromeStyle: 'islands',
        cornerRadius: 'soft',
        density: 'balanced',
        floatingOpacity: 0.94,
        tokenOverrides: {
          '--ui-bg-panel': '#1d1a20',
          '--ui-bg-header': '#17141a',
          '--ui-bg-void': '#121015',
          '--ui-canvas-matte': '#131116',
          '--ui-accent': '#b88ed1',
        },
      }),
      showTopMenuBar: true,
      showDocTabBar: false,
      showStatusBar: true,
      showFloatingSubView: true,
      showFloatingColorCard: true,
      activeColorHex: '#B88ED1',
    },
  },
  {
    num: '08',
    startSec: 22.20,
    endSec: 22.62,
    transition: 'wipe-h',
    studio: {
      id: 'p08-gallery-daylight',
      indexTag: '08/10',
      name: 'Gallery Daylight',
      metaTag: 'DAYLIGHT CRISP · PRUSSIAN BLUE · COLLAPSED TABLET EDGES',
      workspaceLabel: 'Gallery Tablet',
      layout: 'minimalist-tablet',
      appearance: makeAppearance('daylight-crisp', {
        accent: 'prussian',
        chromeStyle: 'islands',
        cornerRadius: 'soft',
        density: 'comfortable',
        iconStrokeWidth: 1.85,
        tokenOverrides: {
          '--ui-bg-panel': '#eaebec',
          '--ui-bg-header': '#e2e4e6',
          '--ui-bg-void': '#d3d3d4',
          '--ui-canvas-matte': '#d3d3d4',
          '--ui-accent': '#0a5a9a',
        },
      }),
      showTopMenuBar: true,
      showDocTabBar: false,
      showStatusBar: true,
      showBottomDock: true,
      activeColorHex: '#0A5A9A',
    },
  },
  {
    num: '09',
    startSec: 22.62,
    endSec: 23.02,
    transition: 'cut',
    studio: {
      id: 'p09-drafting-ochre',
      indexTag: '09/10',
      name: 'Drafting Ochre',
      metaTag: 'WARM 18% MID-GREY · YELLOW OCHRE · SPLIT VALUE NAV · GRID TILES',
      workspaceLabel: 'Value Drafting',
      layout: 'mirrored-drafting',
      mirrored: true,
      appearance: makeAppearance('studio-neutral-18', {
        surfaceWarmth: 36,
        accent: 'ochre',
        chromeStyle: 'hairline',
        cornerRadius: 'machined',
        density: 'compact',
        brushListStyle: 'grid',
        sliderStyle: 'track',
        fontProfile: 'technical',
        tokenOverrides: {
          '--ui-bg-panel': '#4c4944',
          '--ui-bg-header': '#43403c',
          '--ui-bg-void': '#3a3834',
          '--ui-canvas-matte': '#5c5852',
          '--ui-accent': '#d9a255',
        },
      }),
      showTopMenuBar: true,
      showDocTabBar: true,
      showStatusBar: true,
      navigatorMode: 'split',
      activeColorHex: '#D9A255',
    },
  },
  {
    num: '10',
    startSec: 23.02,
    endSec: 23.40,
    transition: 'cut',
    studio: {
      id: 'p10-stark-printmaker',
      indexTag: '10/10',
      name: 'Stark Printmaker Ink',
      metaTag: 'CRISP PAPER #F5F4F0 · PURE INK #111111 · SHARP 1PX FLAT COCKPIT',
      workspaceLabel: 'Printmaker Ink',
      layout: 'printmaker-cockpit',
      appearance: makeAppearance('daylight-crisp', {
        accent: 'neutral',
        chromeStyle: 'flat',
        cornerRadius: 'sharp',
        density: 'compact',
        fontProfile: 'technical',
        sliderStyle: 'track',
        brushListStyle: 'grid',
        iconStrokeWidth: 1.5,
        borderCrispness: 92,
        tokenOverrides: {
          '--ui-bg-panel': '#f5f4f0',
          '--ui-bg-header': '#eceae3',
          '--ui-bg-control': '#e7e5de',
          '--ui-bg-void': '#d8d5cc',
          '--ui-canvas-matte': '#e3e1da',
          '--ui-accent': '#111111',
          '--ui-border-default': 'rgba(17, 17, 17, 0.24)',
          '--ui-border-subtle': 'rgba(17, 17, 17, 0.14)',
        },
      }),
      showTopMenuBar: true,
      showDocTabBar: true,
      showStatusBar: true,
      navigatorMode: 'bw',
      activeColorHex: '#111111',
      mangaScreentone: true,
    },
  },
];
