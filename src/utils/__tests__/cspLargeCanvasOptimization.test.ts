import { describe, it, expect, vi } from 'vitest';
import {
  ViewportCompositor,
  ViewportTransform,
  COMPOSITOR_VERTEX_SHADER,
  COMPOSITOR_FRAGMENT_SHADER,
  COMPOSITOR_INSTANCED_VERTEX_SHADER,
  COMPOSITOR_INSTANCED_FRAGMENT_SHADER,
  VIEWPORT_DRAFT_VERTEX_SHADER,
} from '../compositor';
import { SparseTileGrid, createTileBuffer } from '../tileEngine';
import { TileMemoryManager } from '../tileEngine/memoryManager';
import { InMemoryScratchDiskDriver } from '../tileEngine/scratchDriver';
import { InputStabilizer } from '../../engine/InputStabilizer';
import { TaperEngine } from '../../engine/TaperEngine';
import { SplineGenerator } from '../../engine/SplineGenerator';
import { docBoundsToViewportScissor } from '../compositor/bounds';
import { LayerItem } from '../../types/editor';

function createRichMockWebGL2(opts?: { maxArrayLayers?: number; maxTextureSize?: number }) {
  const maxArrayLayers = opts?.maxArrayLayers ?? 512;
  const maxTextureSize = opts?.maxTextureSize ?? 4096;
  const calls: Array<{ name: string; args: any[] }> = [];
  const drawEvents: Array<{ type: string; programTag: string; count: number }> = [];
  const shaderSrc = new WeakMap<object, string>();
  const programTag = new WeakMap<object, string>();
  let activeProgram: any = null;
  let boundFbo: any = null;

  const gl: any = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    STREAM_DRAW: 0x88e0,
    FLOAT: 0x1406,
    TRIANGLES: 0x0004,
    TEXTURE_2D: 0x0de1,
    TEXTURE_2D_ARRAY: 0x8c1a,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE2: 0x84c2,
    TEXTURE3: 0x84c3,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    CLAMP_TO_EDGE: 0x812f,
    LINEAR: 0x2601,
    NEAREST: 0x2600,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    UNSIGNED_BYTE: 0x1401,
    UNPACK_ALIGNMENT: 0x0cf5,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    COLOR_BUFFER_BIT: 0x4000,
    STENCIL_BUFFER_BIT: 0x0400,
    BLEND: 0x0be2,
    SCISSOR_TEST: 0x0c11,
    ONE: 1,
    ZERO: 0,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    DST_ALPHA: 0x0304,
    STENCIL_TEST: 0x0b90,
    ALWAYS: 0x0207,
    EQUAL: 0x0202,
    KEEP: 0x1e00,
    REPLACE: 0x1e01,
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    FRAMEBUFFER_BINDING: 0x8ca6,
    COLOR_ATTACHMENT0: 0x8ce0,
    STENCIL_ATTACHMENT: 0x8d20,
    RENDERBUFFER: 0x8d41,
    STENCIL_INDEX8: 0x8d48,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_RENDERBUFFER_SIZE: 0x84e8,
    MAX_ARRAY_TEXTURE_LAYERS: 0x88ff,
    createShader: () => ({}),
    shaderSource: (sh: object, src: string) => shaderSrc.set(sh, src),
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    createProgram: () => ({}),
    attachShader: (prog: object, sh: object) => {
      const src = shaderSrc.get(sh) || '';
      if (src === COMPOSITOR_INSTANCED_VERTEX_SHADER) programTag.set(prog, 'instanced');
      else if (src === VIEWPORT_DRAFT_VERTEX_SHADER) programTag.set(prog, 'viewportDraft');
      else if (src === COMPOSITOR_VERTEX_SHADER && !programTag.has(prog)) programTag.set(prog, 'standard');
      else if (src.includes('u_blitTexture')) programTag.set(prog, 'blit');
      else if (src.includes('u_sceneTexture')) programTag.set(prog, 'softProof');
      else if (src.includes('u_lutTexture')) programTag.set(prog, 'adjustment');
      else if (src.includes('POISSON_KERNEL')) programTag.set(prog, 'styles');
      else if (src.includes('a_docPos')) programTag.set(prog, 'framePoly');
    },
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    getUniformLocation: (prog: object, name: string) => ({ prog, name }),
    getAttribLocation: (_prog: object, name: string) => (name === 'a_instanceData' ? 1 : 0),
    useProgram: (prog: any) => {
      activeProgram = prog;
    },
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: (...args: any[]) => calls.push({ name: 'bufferData', args }),
    createVertexArray: () => ({}),
    bindVertexArray: () => {},
    deleteVertexArray: () => {},
    enableVertexAttribArray: () => {},
    disableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    vertexAttribDivisor: () => {},
    createTexture: () => ({ id: Math.random() }),
    deleteTexture: () => {},
    activeTexture: () => {},
    bindTexture: () => {},
    texParameteri: (...args: any[]) => calls.push({ name: 'texParameteri', args }),
    generateMipmap: (...args: any[]) => calls.push({ name: 'generateMipmap', args }),
    texImage2D: (...args: any[]) => calls.push({ name: 'texImage2D', args }),
    texSubImage2D: (...args: any[]) => calls.push({ name: 'texSubImage2D', args }),
    texStorage3D: (...args: any[]) => calls.push({ name: 'texStorage3D', args }),
    texSubImage3D: (...args: any[]) => calls.push({ name: 'texSubImage3D', args }),
    pixelStorei: (...args: any[]) => calls.push({ name: 'pixelStorei', args }),
    createFramebuffer: () => ({ id: Math.random() }),
    deleteFramebuffer: () => {},
    bindFramebuffer: (target: number, fbo: any) => {
      if (target === 0x8d40 || target === 0x8ca9) boundFbo = fbo;
    },
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    blitFramebuffer: (...args: any[]) => calls.push({ name: 'blitFramebuffer', args }),
    createRenderbuffer: () => ({}),
    deleteRenderbuffer: () => {},
    bindRenderbuffer: () => {},
    renderbufferStorage: () => {},
    framebufferRenderbuffer: () => {},
    getParameter: (pname: number) => {
      if (pname === 0x8ca6) return boundFbo;
      if (pname === 0x88ff) return maxArrayLayers;
      if (pname === 0x0d33 || pname === 0x84e8) return maxTextureSize;
      return 0;
    },
    viewport: () => {},
    scissor: (...args: any[]) => calls.push({ name: 'scissor', args }),
    clearColor: () => {},
    clear: () => {},
    enable: (...args: any[]) => calls.push({ name: 'enable', args }),
    disable: (...args: any[]) => calls.push({ name: 'disable', args }),
    isEnabled: () => false,
    blendFunc: () => {},
    colorMask: () => {},
    stencilMask: () => {},
    stencilFunc: () => {},
    stencilOp: () => {},
    uniform1i: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    uniform3f: () => {},
    uniform4f: () => {},
    drawArrays: (_mode: number, _first: number, count: number) => {
      drawEvents.push({
        type: 'drawArrays',
        programTag: (activeProgram && programTag.get(activeProgram)) || 'unknown',
        count,
      });
    },
    drawArraysInstanced: (_mode: number, _first: number, _count: number, instances: number) => {
      drawEvents.push({
        type: 'drawArraysInstanced',
        programTag: (activeProgram && programTag.get(activeProgram)) || 'unknown',
        count: instances,
      });
    },
    deleteProgram: () => {},
    deleteBuffer: () => {},
  };

  const canvas = {
    width: 1280,
    height: 720,
    getContext: (type: string) => (type === 'webgl2' ? gl : null),
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLCanvasElement;

  return { canvas, gl, calls, drawEvents };
}

function writeTestPixel(grid: SparseTileGrid, layerId: string, x: number, y: number) {
  const px = new Uint8ClampedArray([30, 60, 200, 255]);
  grid.writeImageData(layerId, { data: px, width: 1, height: 1 }, x, y, 'color-32bit');
}

describe('CSP-Level Large Canvas & Manga Performance Optimizations', () => {
  it('caches sibling layers inside an active manga frame-folder and culls off-screen frame-folders', () => {
    const { canvas, drawEvents } = createRichMockWebGL2();
    const compositor = new ViewportCompositor(canvas);
    const grid = new SparseTileGrid();
    const dims = { width: 6071, height: 8598, dpi: 600 };

    // Frame folder 1 (visible panel near center: x=2600..3500, y=3800..4700) with 5 child layers
    // Frame folder 2 (completely off-screen panel at bottom-right: x=5400..6000, y=7900..8500)
    const layers: LayerItem[] = [
      {
        id: 'ff-offscreen',
        name: 'Offscreen Panel',
        type: 'frame-folder',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        locked: false,
        parentId: null,
        comicFrames: [
          {
            id: 'f-off',
            layerId: 'ff-offscreen',
            polygon: [
              { x: 5400, y: 7900 },
              { x: 6000, y: 7900 },
              { x: 6000, y: 8500 },
              { x: 5400, y: 8500 },
            ],
            borderWidth: 6,
            gutterVertical: 40,
            gutterHorizontal: 40,
            strokeColor: '#000000',
            fillColor: '#ffffff',
            fillBackground: true,
            clipChildren: true,
          },
        ],
      },
      {
        id: 'offscreen-child',
        name: 'Offscreen Ink',
        type: 'raster',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        locked: false,
        parentId: 'ff-offscreen',
      },
      {
        id: 'ff-active',
        name: 'Active Panel',
        type: 'frame-folder',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        locked: false,
        parentId: null,
        comicFrames: [
          {
            id: 'f-vis',
            layerId: 'ff-active',
            polygon: [
              { x: 2600, y: 3800 },
              { x: 3500, y: 3800 },
              { x: 3500, y: 4700 },
              { x: 2600, y: 4700 },
            ],
            borderWidth: 6,
            gutterVertical: 40,
            gutterHorizontal: 40,
            strokeColor: '#000000',
            fillColor: '#ffffff',
            fillBackground: true,
            clipChildren: true,
          },
        ],
      },
      { id: 'c-above-2', name: 'Highlights', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: 'ff-active' },
      { id: 'c-above-1', name: 'Balloons', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: 'ff-active' },
      { id: 'c-active', name: 'Active Ink', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: 'ff-active' },
      { id: 'c-below-1', name: 'Screentone', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: 'ff-active' },
      { id: 'c-below-2', name: 'Flat Fill', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: 'ff-active' },
    ];

    for (const id of ['c-above-2', 'c-above-1', 'c-active', 'c-below-1', 'c-below-2']) {
      writeTestPixel(grid, id, 3000, 4200);
    }
    writeTestPixel(grid, 'offscreen-child', 5600, 8100);

    // Zoomed into Active Panel at 100% (off-screen panel at 5400..6000 is far outside viewport)
    const transform: ViewportTransform = { pan: { x: 640, y: 360 }, zoom: 1.0, rotation: 0 };

    // Frame 1 (cold): builds intra-folder below & above caches once
    compositor.render(layers, transform, dims, grid, {
      dimensions: dims,
      devicePixelRatio: 1,
      activeLayerId: 'c-active',
    });
    expect(compositor.getFolderCacheStats()).toEqual({
      belowRebuilds: 1,
      aboveRebuilds: 1,
      cacheHits: 0,
    });
    // Only 2 framePoly draws (fill + border for Active Panel); Offscreen Panel was completely culled!
    const coldFramePolys = drawEvents.filter((d) => d.programTag === 'framePoly');
    expect(coldFramePolys.length).toBe(2);

    // Frame 2 (hot drawing frame on c-active): ZERO sibling layers redrawn!
    drawEvents.length = 0;
    writeTestPixel(grid, 'c-active', 3020, 4220);
    compositor.render(layers, transform, dims, grid, {
      dimensions: dims,
      devicePixelRatio: 1,
      activeLayerId: 'c-active',
    });
    expect(compositor.getFolderCacheStats()).toEqual({
      belowRebuilds: 1,
      aboveRebuilds: 1,
      cacheHits: 1,
    });
    // Only ONE instanced tile draw (for c-active) instead of 5 (all siblings inside the panel)!
    const hotTileBatches = drawEvents.filter((d) => d.programTag === 'instanced');
    expect(hotTileBatches.length).toBe(1);
  });

  it('bypasses stack cache FBO rebuilds during continuous pan/zoom camera motion and repopulates on settle', () => {
    const { canvas } = createRichMockWebGL2();
    const compositor = new ViewportCompositor(canvas);
    const grid = new SparseTileGrid();
    const dims = { width: 4096, height: 4096, dpi: 600 };

    const layers: LayerItem[] = [
      { id: 'top', name: 'Top', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: null },
      { id: 'mid', name: 'Mid', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: null },
      { id: 'bot', name: 'Bot', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: null },
    ];
    for (const id of ['top', 'mid', 'bot']) writeTestPixel(grid, id, 2048, 2048);

    // Frame 1: cold stationary render populates caches
    compositor.render(layers, { pan: { x: 640, y: 360 }, zoom: 0.5, rotation: 0 }, dims, grid, {
      dimensions: dims,
      devicePixelRatio: 1,
      activeLayerId: 'mid',
    });
    expect(compositor.getStackCacheStats()).toEqual({ belowRebuilds: 1, aboveRebuilds: 1, cacheHits: 0 });

    // Frames 2..6: continuous pan/zoom motion must NOT rebuild below/above stack caches!
    for (let i = 1; i <= 5; i++) {
      compositor.render(
        layers,
        { pan: { x: 640 + i * 25, y: 360 + i * 10 }, zoom: 0.5 + i * 0.05, rotation: 0 },
        dims,
        grid,
        { dimensions: dims, devicePixelRatio: 1, activeLayerId: 'mid' }
      );
    }
    expect(compositor.getStackCacheStats()).toEqual({ belowRebuilds: 1, aboveRebuilds: 1, cacheHits: 0 });

    // Frame 7: stationary frame after motion settles cleanly rebuilds stack caches once
    compositor.render(
      layers,
      { pan: { x: 765, y: 410 }, zoom: 0.75, rotation: 0 },
      dims,
      grid,
      { dimensions: dims, devicePixelRatio: 1, activeLayerId: 'mid' }
    );
    expect(compositor.getStackCacheStats()).toEqual({ belowRebuilds: 2, aboveRebuilds: 2, cacheHits: 0 });
  });

  it('skips costly per-frame generateMipmap on screen-matched draftCanvas below 50% zoom', () => {
    const { canvas, calls } = createRichMockWebGL2();
    const compositor = new ViewportCompositor(canvas);
    const grid = new SparseTileGrid();
    const dims = { width: 6071, height: 8598, dpi: 600 };
    const layers: LayerItem[] = [
      { id: 'ink', name: 'Ink', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: null },
    ];

    // Screen-matched draft at zoom = 0.12, dpr = 1 -> draftScale = 0.15 (minification = 1.25 <= 1.5)
    const screenMatchedDraft = {
      width: 912,
      height: 1290,
      __draftHasContent: true,
      __draftVersion: 1,
      __draftSpace: 'document',
      __draftScale: 0.15,
      __draftDocRect: { x: 0, y: 0, width: 6071, height: 8598 },
    } as unknown as HTMLCanvasElement;

    calls.length = 0;
    for (let v = 1; v <= 8; v++) {
      (screenMatchedDraft as any).__draftVersion = v;
      compositor.render(layers, { pan: { x: 640, y: 360 }, zoom: 0.12, rotation: 0 }, dims, grid, {
        dimensions: dims,
        devicePixelRatio: 1,
        activeLayerId: 'ink',
        activeDraftLayerId: 'ink',
        activeDraftCanvas: screenMatchedDraft,
        activeDraftDirtyRect: { x: 0, y: 0, width: 6071, height: 8598 },
        activeDraftVersion: v,
        activeDraftSpace: 'document',
        activeDraftOpacity: 1.0,
      });
    }
    expect(calls.filter((c) => c.name === 'generateMipmap').length).toBe(0);
  });

  it('caches adjustment LUT textures per layer so 2+ visible adjustment layers do not thrash uploads', () => {
    const { canvas, calls } = createRichMockWebGL2();
    const compositor = new ViewportCompositor(canvas);
    const grid = new SparseTileGrid();
    const dims = { width: 1024, height: 1024, dpi: 300 };
    writeTestPixel(grid, 'base', 100, 100);

    const layers: LayerItem[] = [
      {
        id: 'adj-2',
        name: 'Levels',
        type: 'adjustment',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        locked: false,
        parentId: null,
        adjustmentData: { type: 'levels', blackPoint: 10, whitePoint: 245, gamma: 1.1, channel: 'rgb' },
      },
      {
        id: 'adj-1',
        name: 'Levels 2',
        type: 'adjustment',
        visible: true,
        opacity: 1,
        blendMode: 'normal',
        locked: false,
        parentId: null,
        adjustmentData: { type: 'levels', blackPoint: 5, whitePoint: 250, gamma: 0.9, channel: 'rgb' },
      },
      { id: 'base', name: 'Base', type: 'raster', visible: true, opacity: 1, blendMode: 'normal', locked: false, parentId: null },
    ];

    const transform: ViewportTransform = { pan: { x: 512, y: 512 }, zoom: 1.0, rotation: 0 };
    calls.length = 0;
    compositor.render(layers, transform, dims, grid, {
      dimensions: dims,
      devicePixelRatio: 1,
      activeLayerId: 'base',
      bypassStackCache: true,
    });
    const lutUploadsFrame1 = calls.filter((c) => c.name === 'texImage2D' && c.args[3] === 256 && c.args[4] === 1);
    expect(lutUploadsFrame1.length).toBe(2);

    // Frame 2 with unchanged adjustments must upload ZERO LUTs
    calls.length = 0;
    compositor.render(layers, transform, dims, grid, {
      dimensions: dims,
      devicePixelRatio: 1,
      activeLayerId: 'base',
      bypassStackCache: true,
    });
    const lutUploadsFrame2 = calls.filter((c) => c.name === 'texImage2D' && c.args[3] === 256 && c.args[4] === 1);
    expect(lutUploadsFrame2.length).toBe(0);
  });

  it('short-circuits screentone 2x2 supersampling in GLSL when converged to continuous density', () => {
    for (const shader of [COMPOSITOR_FRAGMENT_SHADER, COMPOSITOR_INSTANCED_FRAGMENT_SHADER]) {
      const earlyOutIdx = shader.indexOf('if (moireBlend <= 0.001)');
      const sample0Idx = shader.indexOf('float s0 = evalScreentoneInkAtPixel');
      expect(earlyOutIdx).toBeGreaterThan(-1);
      expect(sample0Idx).toBeGreaterThan(earlyOutIdx);
    }
  });

  it('maintains identical screen-space stabilizer lag at 0.10x zoom (600 DPI manga) and 1.0x zoom', () => {
    const runAtZoom = (zoom: number) => {
      const stab = new InputStabilizer();
      stab.setStabilizerLevel(18);
      stab.setZoomScale(zoom);
      let finalLagScreen = 0;
      for (let i = 0; i <= 80; i++) {
        const screenX = i * 4.0;
        const docX = screenX / zoom;
        const s = stab.process(docX, 0, 0.7, 1000 + i * 4);
        finalLagScreen = Math.abs(docX - s.x) * zoom;
      }
      return finalLagScreen;
    };

    const lag1x = runAtZoom(1.0);
    const lag010x = runAtZoom(0.1);
    // Previously 0.15 zoom clamp caused 1.5x lag distortion at 0.10x zoom!
    expect(Math.abs(lag010x - lag1x)).toBeLessThan(0.25);
  });

  it('provides crisp, polling-rate-independent pressure smoothing in TaperEngine and overshoot-free SplineGenerator', () => {
    // At stabilization=0, pressure release responds crisply within 1-2 ticks instead of 8-sample lag
    const taper0 = new TaperEngine();
    taper0.smoothPressure(0.9, 4, 0);
    const after1 = taper0.smoothPressure(0.1, 4, 0);
    expect(after1).toBeLessThan(0.35);

    // Polling-rate independence: 16ms total elapsed at 60Hz (1x16ms) vs 250Hz (4x4ms) converges similarly
    const t60 = new TaperEngine();
    t60.smoothPressure(1.0, 16, 20);
    const p60 = t60.smoothPressure(0.2, 16, 20);

    const t250 = new TaperEngine();
    t250.smoothPressure(1.0, 4, 20);
    let p250 = 1.0;
    for (let i = 0; i < 4; i++) {
      p250 = t250.smoothPressure(0.2, 4, 20);
    }
    expect(Math.abs(p60 - p250)).toBeLessThan(0.08);

    // SplineGenerator clamps c1/c2 pressure & width inside [min(p1,p2), max(p1,p2)] (zero ringing)
    const sg = new SplineGenerator();
    const seg = sg.generateCatmullRomSegment(
      { x: 0, y: 0, pressure: 0.0, width: 1 },
      { x: 20, y: 0, pressure: 0.9, width: 20 },
      { x: 40, y: 0, pressure: 0.9, width: 20 },
      { x: 60, y: 0, pressure: 0.0, width: 1 }
    );
    expect(seg.c1.pressure).toBeLessThanOrEqual(0.9);
    expect(seg.c2.pressure).toBeLessThanOrEqual(0.9);
    expect(seg.c1.width).toBeLessThanOrEqual(20);
    expect(seg.c2.width).toBeLessThanOrEqual(20);
  });

  it('projects document bounds accurately to bottom-left WebGL viewport scissor rects', () => {
    const scissor = docBoundsToViewportScissor(
      { minX: 400, minY: 200, maxX: 600, maxY: 300 },
      { pan: { x: 500, y: 400 }, zoom: 1.0, rotation: 0 },
      1000,
      800,
      1000,
      800,
      1,
      0
    );
    expect(scissor).toEqual({ x: 400, y: 500, width: 200, height: 100 });
  });

  it('preserves zoomed-out LOD tiles and triggers page-in when LOD-0 children are paged to scratch disk', async () => {
    const grid = new SparseTileGrid();
    const driver = new InMemoryScratchDiskDriver();
    const mm = new TileMemoryManager(grid, {
      driver,
      sessionId: 'doc-paged-lod',
      budgetMb: 1,
    });
    grid.setMemoryManager(mm);

    const tile = createTileBuffer('ink', 0, 0, 'color-32bit', 0);
    tile.data!.fill(200);
    grid.setTile('ink', 0, 0, tile);

    // Build LOD 1 tile first
    const lod1Before = grid.generateLodTile('ink', 0, 0, 1);
    expect(lod1Before).not.toBeNull();
    expect(lod1Before!.data).not.toBeNull();

    // Evict LOD 0 tile to scratch disk (simulating memory pressure)
    await driver.writeTiles('doc-paged-lod', [
      { layerId: 'ink', tileX: 0, tileY: 0, data: tile.data! },
    ]);
    tile.data = null;
    tile.isPagedToDisk = true;
    grid.markLodAncestorsDirty('ink', 0, 0);

    const reqSpy = vi.spyOn(mm, 'requestTileData');
    // Requesting LOD 1 while LOD 0 is paged out MUST NOT delete LOD 1 — must request page-in!
    const lod1DuringPageIn = grid.generateLodTile('ink', 0, 0, 1);
    expect(reqSpy).toHaveBeenCalledTimes(1);
    expect(lod1DuringPageIn).not.toBeNull();
    expect(grid.isLodTileDirty('ink', 0, 0, 1)).toBe(true);
  });
});
