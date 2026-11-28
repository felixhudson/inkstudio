import { describe, it, expect, beforeEach } from 'vitest';
import {
  DEFAULT_GRADIENT_SETTINGS,
  constrainGradientEndpoint,
  createDefaultGradientMesh,
  getGradientMeshCentroid,
  getSelectedMeshNodeIndices,
  invertGradientMeshSelection,
  rasterizeMeshGradientToRgba,
  renderGradientToTileGrid,
  resolveGradientStops,
  rotateGradientMeshFromBase,
  rotateGradientMeshVertices,
  sampleGradientStops,
  selectAllGradientMeshNodes,
  selectGradientMeshNodesInRect,
  setGradientMeshRotation,
  toggleGradientMeshNodeSelection,
  updateGradientMeshNodes,
} from '../gradientEngine';
import { SparseTileGrid } from '../tileEngine';
import { toolStoreActions, useToolStore } from '../../stores';

describe('Gradient Engine (Linear / Radial / Mesh)', () => {
  it('interpolates multi-stop RGBA colors with clamp, repeat, reflect, and reverse', () => {
    const stops = resolveGradientStops(
      {
        ...DEFAULT_GRADIENT_SETTINGS,
        useForegroundBackground: false,
        stops: [
          { id: 'a', offset: 0, color: '#000000', opacity: 1 },
          { id: 'b', offset: 1, color: '#ffffff', opacity: 0.5 },
        ],
      },
      '#ff0000',
      '#00ff00'
    );

    const out: [number, number, number, number] = [0, 0, 0, 0];
    sampleGradientStops(stops, 0.5, 'clamp', false, out);
    expect(out[0]).toBeCloseTo(127.5, 1);
    expect(out[3]).toBeCloseTo(191.25, 1);

    // Clamp outside [0,1]
    sampleGradientStops(stops, 1.5, 'clamp', false, out);
    expect(out[0]).toBe(255);

    // Repeat wraps 1.25 -> 0.25
    sampleGradientStops(stops, 1.25, 'repeat', false, out);
    expect(out[0]).toBeCloseTo(63.75, 1);

    // Reflect bounces 1.25 -> 0.75
    sampleGradientStops(stops, 1.25, 'reflect', false, out);
    expect(out[0]).toBeCloseTo(191.25, 1);

    // Reverse inverts t
    sampleGradientStops(stops, 0.25, 'clamp', true, out);
    expect(out[0]).toBeCloseTo(191.25, 1);
  });

  it('snaps gradient endpoints to 15-degree increments when constrained', () => {
    const snapped = constrainGradientEndpoint({ x: 0, y: 0 }, { x: 100, y: 12 });
    expect(Math.atan2(snapped.y, snapped.x)).toBeCloseTo(0, 5);
    expect(Math.hypot(snapped.x, snapped.y)).toBeCloseTo(Math.hypot(100, 12), 4);
  });

  it('renders linear gradient into SparseTileGrid respecting selection mask and undo tileDeltas', () => {
    const grid = new SparseTileGrid();
    const dims = { width: 128, height: 128 };
    const layerId = 'layer-grad';

    const res = renderGradientToTileGrid({
      grid,
      layerId,
      dimensions: dims,
      targetFormat: 'color-32bit',
      settings: {
        ...DEFAULT_GRADIENT_SETTINGS,
        type: 'linear',
        dither: false,
        useForegroundBackground: true,
      },
      primaryColor: '#ff0000',
      secondaryColor: '#0000ff',
      start: { x: 10, y: 50 },
      end: { x: 110, y: 50 },
      selection: {
        type: 'rect',
        bounds: { x: 20, y: 20, width: 80, height: 80 },
      },
    });

    expect(res.modified).toBe(true);
    expect(res.tileDeltas.length).toBeGreaterThan(0);

    // Outside selection must stay transparent
    expect(grid.getPixelRGBA(layerId, 5, 5)[3]).toBe(0);

    // Inside selection: left side reddish, right side bluish
    const leftPx = grid.getPixelRGBA(layerId, 22, 50);
    const rightPx = grid.getPixelRGBA(layerId, 98, 50);
    expect(leftPx[0]).toBeGreaterThan(200);
    expect(leftPx[2]).toBeLessThan(60);
    expect(rightPx[2]).toBeGreaterThan(200);
    expect(rightPx[0]).toBeLessThan(60);

    // Undo restores clean empty layer
    grid.applyTileDeltas(res.tileDeltas, 'undo');
    expect(grid.getPixelRGBA(layerId, 50, 50)[3]).toBe(0);
  });

  it('renders radial gradient centered at start with radius to end and respects alphaLock', () => {
    const grid = new SparseTileGrid();
    const dims = { width: 100, height: 100 };
    const layerId = 'layer-rad';
    // Paint an opaque 40x40 square at (30,30)
    const sq = new Uint8ClampedArray(40 * 40 * 4);
    for (let i = 0; i < sq.length; i += 4) {
      sq[i] = 128;
      sq[i + 1] = 128;
      sq[i + 2] = 128;
      sq[i + 3] = 255;
    }
    grid.writeImageData(layerId, { data: sq, width: 40, height: 40 }, 30, 30, 'color-32bit', true);

    const res = renderGradientToTileGrid({
      grid,
      layerId,
      dimensions: dims,
      targetFormat: 'color-32bit',
      settings: {
        ...DEFAULT_GRADIENT_SETTINGS,
        type: 'radial',
        dither: false,
        useForegroundBackground: true,
      },
      primaryColor: '#ffffff',
      secondaryColor: '#000000',
      start: { x: 50, y: 50 },
      end: { x: 70, y: 50 },
      alphaLock: true,
    });

    expect(res.modified).toBe(true);
    // Transparent pixel outside opaque square stays transparent under alphaLock
    expect(grid.getPixelRGBA(layerId, 10, 10)[3]).toBe(0);
    // Center is bright white, outer edge of circle is dark
    expect(grid.getPixelRGBA(layerId, 50, 50)[0]).toBeGreaterThan(230);
    expect(grid.getPixelRGBA(layerId, 69, 50)[0]).toBeLessThan(35);
  });

  it('renders bicubic Mesh Gradient with displaced nodes cleanly into RGBA and SparseTileGrid', () => {
    const mesh = createDefaultGradientMesh(
      { x: 0, y: 0, width: 64, height: 64 },
      3,
      3,
      '#ff0000',
      '#00ff00'
    );
    // Override corners for deterministic verification
    mesh.nodes[0].color = '#ff0000';
    mesh.nodes[2].color = '#00ff00';
    mesh.nodes[6].color = '#0000ff';
    mesh.nodes[8].color = '#ffff00';
    // Displace center node
    mesh.nodes[4].x = 40;
    mesh.nodes[4].y = 40;
    mesh.nodes[4].color = '#ffffff';

    const buf = rasterizeMeshGradientToRgba(mesh, 0, 0, 64, 64, 1, 1, false, 6);
    // Top-left pixel near red
    expect(buf[(2 * 64 + 2) * 4]).toBeGreaterThan(200);
    expect(buf[(2 * 64 + 2) * 4 + 3]).toBe(255);
    // Displaced center node pixel near white
    const cOff = (40 * 64 + 40) * 4;
    expect(buf[cOff]).toBeGreaterThan(220);
    expect(buf[cOff + 1]).toBeGreaterThan(220);
    expect(buf[cOff + 2]).toBeGreaterThan(220);

    // Commit to tile grid
    const grid = new SparseTileGrid();
    const res = renderGradientToTileGrid({
      grid,
      layerId: 'layer-mesh',
      dimensions: { width: 64, height: 64 },
      targetFormat: 'color-32bit',
      settings: { ...DEFAULT_GRADIENT_SETTINGS, type: 'mesh', dither: false },
      primaryColor: '#000000',
      secondaryColor: '#ffffff',
      mesh,
    });
    expect(res.modified).toBe(true);
    expect(grid.getPixelRGBA('layer-mesh', 40, 40)[0]).toBeGreaterThan(220);
  });

  describe('Gradient Mesh simultaneous rotation & multi-vertex color editing', () => {
    beforeEach(() => {
      toolStoreActions.setActiveGradientMesh(null);
      toolStoreActions.selectTool('brush');
      toolStoreActions.updateGradientSettings({ type: 'linear' });
    });

    it('rotates all mesh vertices simultaneously around centroid without drift and renders rotated colors', () => {
      const base = createDefaultGradientMesh(
        { x: 0, y: 0, width: 64, height: 64 },
        3,
        3,
        '#ff0000',
        '#00ff00'
      );
      base.nodes[0].color = '#ff0000'; // top-left (0, 0)
      base.nodes[2].color = '#00ff00'; // top-right (64, 0)
      base.nodes[6].color = '#0000ff'; // bottom-left (0, 64)
      base.nodes[8].color = '#ffff00'; // bottom-right (64, 64)

      const origCentroid = getGradientMeshCentroid(base);
      expect(origCentroid.x).toBeCloseTo(32, 5);
      expect(origCentroid.y).toBeCloseTo(32, 5);

      // Rotate all vertices +90° simultaneously
      const rot90 = rotateGradientMeshVertices(base, 90);
      expect(rot90.rotationDeg).toBeCloseTo(90, 5);
      const rotCentroid = getGradientMeshCentroid(rot90);
      expect(rotCentroid.x).toBeCloseTo(32, 5);
      expect(rotCentroid.y).toBeCloseTo(32, 5);
      // (0, 0) around (32, 32) rotated +90° -> (64, 0); (64, 64) -> (0, 64)
      expect(rot90.nodes[0].x).toBeCloseTo(64, 4);
      expect(rot90.nodes[0].y).toBeCloseTo(0, 4);
      expect(rot90.nodes[8].x).toBeCloseTo(0, 4);
      expect(rot90.nodes[8].y).toBeCloseTo(64, 4);
      // Center node stays at centroid
      expect(rot90.nodes[4].x).toBeCloseTo(32, 4);
      expect(rot90.nodes[4].y).toBeCloseTo(32, 4);

      // rotateGradientMeshFromBase gives exact angle from initial positions without drift
      const basePositions = base.nodes.map((n) => ({ x: n.x, y: n.y }));
      const rot180 = rotateGradientMeshFromBase(basePositions, 0, base, 180, origCentroid);
      expect(rot180.rotationDeg).toBeCloseTo(180, 5);
      expect(rot180.nodes[0].x).toBeCloseTo(64, 4);
      expect(rot180.nodes[0].y).toBeCloseTo(64, 4);

      // Rasterizing 180°-rotated mesh places red node (originally top-left) at bottom-right
      const buf = rasterizeMeshGradientToRgba(rot180, 0, 0, 64, 64, 1, 1, false, 6);
      const brOff = (61 * 64 + 61) * 4;
      expect(buf[brOff]).toBeGreaterThan(200);
      expect(buf[brOff + 1]).toBeLessThan(60);
      expect(buf[brOff + 2]).toBeLessThan(60);

      // Setting absolute rotation back to 0° restores original positions
      const restored = setGradientMeshRotation(rot90, 0);
      expect(restored.rotationDeg).toBeCloseTo(0, 5);
      expect(restored.nodes[0].x).toBeCloseTo(0, 4);
      expect(restored.nodes[0].y).toBeCloseTo(0, 4);
      expect(restored.nodes[8].x).toBeCloseTo(64, 4);
      expect(restored.nodes[8].y).toBeCloseTo(64, 4);
    });

    it('multi-selects vertices via toggle, marquee rect, select-all, and invert, and batch-updates colors and opacity', () => {
      let mesh = createDefaultGradientMesh(
        { x: 10, y: 10, width: 100, height: 100 },
        3,
        3,
        '#111111',
        '#222222'
      );
      expect(getSelectedMeshNodeIndices(mesh)).toEqual([0]);

      // Toggle vertices 2 and 4 into multi-selection
      mesh = toggleGradientMeshNodeSelection(mesh, 2);
      mesh = toggleGradientMeshNodeSelection(mesh, 4);
      expect(getSelectedMeshNodeIndices(mesh)).toEqual([0, 2, 4]);
      expect(mesh.selectedNodeIndex).toBe(4);

      // Batch-update color & opacity on all 3 selected vertices simultaneously
      const recolored = updateGradientMeshNodes(mesh, getSelectedMeshNodeIndices(mesh), {
        color: '#ff00aa',
        opacity: 0.4,
      });
      for (const idx of [0, 2, 4]) {
        expect(recolored.nodes[idx].color).toBe('#ff00aa');
        expect(recolored.nodes[idx].opacity).toBeCloseTo(0.4, 5);
      }
      // Unselected vertices remain unchanged
      expect(recolored.nodes[1].color).not.toBe('#ff00aa');
      expect(recolored.nodes[1].opacity).toBe(1);

      // Marquee box selection around top row (y = 10, x in [10, 110])
      const topRowSel = selectGradientMeshNodesInRect(recolored, {
        x: 0,
        y: 0,
        width: 120,
        height: 30,
      });
      expect(getSelectedMeshNodeIndices(topRowSel)).toEqual([0, 1, 2]);

      // Additive marquee box adds bottom-right corner (index 8 at x=110, y=110)
      const additiveSel = selectGradientMeshNodesInRect(
        topRowSel,
        { x: 95, y: 95, width: 30, height: 30 },
        true
      );
      expect(getSelectedMeshNodeIndices(additiveSel)).toEqual([0, 1, 2, 8]);

      // Invert selection & select all
      const inverted = invertGradientMeshSelection(additiveSel);
      expect(getSelectedMeshNodeIndices(inverted)).toEqual([3, 4, 5, 6, 7]);
      const allSelected = selectAllGradientMeshNodes(inverted);
      expect(getSelectedMeshNodeIndices(allSelected)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('synchronizes store actions and primary color changes across all selected mesh vertices', () => {
      const mesh = createDefaultGradientMesh(
        { x: 0, y: 0, width: 100, height: 100 },
        2,
        2,
        '#000000',
        '#ffffff'
      );
      toolStoreActions.selectTool('gradient');
      toolStoreActions.updateGradientSettings({ type: 'mesh' });
      toolStoreActions.setActiveGradientMesh(mesh);

      // Select all 4 vertices via store action
      toolStoreActions.selectAllActiveGradientMeshNodes();
      expect(getSelectedMeshNodeIndices(useToolStore.getState().activeGradientMesh!)).toEqual([
        0, 1, 2, 3,
      ]);

      // Picking a new primary color applies to ALL selected vertices simultaneously
      toolStoreActions.setPrimaryColor('#22cc88');
      const afterColor = useToolStore.getState().activeGradientMesh!;
      for (const node of afterColor.nodes) {
        expect(node.color).toBe('#22cc88');
      }

      // Store rotation action rotates all vertices simultaneously
      toolStoreActions.rotateActiveGradientMesh(90);
      const afterRot = useToolStore.getState().activeGradientMesh!;
      expect(afterRot.rotationDeg).toBeCloseTo(90, 5);
      expect(afterRot.nodes[0].x).toBeCloseTo(100, 4);
      expect(afterRot.nodes[0].y).toBeCloseTo(0, 4);

      // Reset rotation via setActiveGradientMeshRotation(0)
      toolStoreActions.setActiveGradientMeshRotation(0);
      const afterReset = useToolStore.getState().activeGradientMesh!;
      expect(afterReset.nodes[0].x).toBeCloseTo(0, 4);
      expect(afterReset.nodes[0].y).toBeCloseTo(0, 4);
    });
  });
});
