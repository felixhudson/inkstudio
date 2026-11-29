import { BrushPresetId } from '../types/editor';
import {
  CommandActionId,
  DockPanelId,
  NavigatorPreviewMode,
  PersistedWorkspaceState,
  QuickAccessItem,
  QuickAccessViewMode,
  QuickBrushPanelOrientation,
  QuickBrushPanelState,
  WorkspaceLayout,
  WorkspacePresetId,
} from '../types/workspace';
import {
  clampNavigatorSplitRatio,
  DEFAULT_NAVIGATOR_SPLIT_RATIO,
  nextNavigatorPreviewMode,
} from '../utils/valueCheck';
import {
  DEFAULT_COMMAND_BAR_IDS,
  DEFAULT_QUICK_ACCESS_ITEMS,
  DEFAULT_QUICK_BRUSH_IDS,
  DetachPanelOptions,
  MovePanelTarget,
  bringFloatingPanelToFrontInLayout,
  cloneLayout,
  closeFloatingPanelInLayout,
  createDefaultQuickBrushPanelState,
  detachPanelToFloatingInLayout,
  dockFloatingPanelInLayout,
  getPresetLayout,
  loadWorkspaceState,
  mergePanelIntoFloatingInLayout,
  moveFloatingPanelInLayout,
  movePanelInLayout,
  resizeColumnInLayout,
  resizeFloatingPanelInLayout,
  resizeGroupSplitInLayout,
  saveWorkspaceState,
  setFloatingActivePanelInLayout,
  setGroupActivePanelInLayout,
  toggleColumnCollapsedInLayout,
  toggleFloatingCollapsedInLayout,
  toggleGroupCollapsedInLayout,
  togglePanelInLayout,
} from '../utils/workspacePresets';
import { migrateLegacyPresetId } from '../utils/brushPresetManager';
import { createStore } from './createStore';
import { useUiStore } from './useUiStore';

export interface WorkspaceStoreState {
  activePreset: WorkspacePresetId;
  layout: WorkspaceLayout;
  savedCustomLayout: WorkspaceLayout | null;
  palettesHidden: boolean;
  openPopover: { colId: string; panelId: DockPanelId } | null;
  quickAccessItems: QuickAccessItem[];
  quickAccessViewMode: QuickAccessViewMode;
  quickBrushPanel: QuickBrushPanelState;
  commandBarIds: CommandActionId[];
  showStatusBar: boolean;
  showDocumentTabs: boolean;
  showCommandBar: boolean;
  navigatorPreviewMode: NavigatorPreviewMode;
  navigatorSplitRatio: number;
  migratedPanels?: DockPanelId[];
  migratedQuickBrushDefaults?: boolean;
}

const createInitialWorkspaceState = (): WorkspaceStoreState => {
  const loaded = loadWorkspaceState();
  return {
    activePreset: loaded.activePreset,
    layout: loaded.layout,
    savedCustomLayout: loaded.savedCustomLayout,
    palettesHidden: false,
    openPopover: null,
    quickAccessItems: loaded.quickAccessItems,
    quickAccessViewMode: loaded.quickAccessViewMode,
    quickBrushPanel: loaded.quickBrushPanel ?? createDefaultQuickBrushPanelState(),
    commandBarIds: loaded.commandBarIds,
    showStatusBar: loaded.showStatusBar,
    showDocumentTabs: loaded.showDocumentTabs,
    showCommandBar: loaded.showCommandBar,
    navigatorPreviewMode: loaded.navigatorPreviewMode ?? 'color',
    navigatorSplitRatio: loaded.navigatorSplitRatio ?? DEFAULT_NAVIGATOR_SPLIT_RATIO,
    migratedPanels: loaded.migratedPanels,
    migratedQuickBrushDefaults: loaded.migratedQuickBrushDefaults ?? true,
  };
};

export const useWorkspaceStore = createStore<WorkspaceStoreState>(createInitialWorkspaceState);

function persistCurrentWorkspace(): void {
  const s = useWorkspaceStore.getState();
  const payload: PersistedWorkspaceState = {
    version: 1,
    activePreset: s.activePreset,
    layout: s.layout,
    savedCustomLayout: s.savedCustomLayout,
    quickAccessItems: s.quickAccessItems,
    quickAccessViewMode: s.quickAccessViewMode,
    quickBrushPanel: s.quickBrushPanel,
    commandBarIds: s.commandBarIds,
    showStatusBar: s.showStatusBar,
    showDocumentTabs: s.showDocumentTabs,
    showCommandBar: s.showCommandBar,
    navigatorPreviewMode: s.navigatorPreviewMode,
    navigatorSplitRatio: s.navigatorSplitRatio,
    migratedPanels: s.migratedPanels,
    migratedQuickBrushDefaults: s.migratedQuickBrushDefaults ?? true,
  };
  saveWorkspaceState(payload);
}

export const workspaceStoreActions = {
  applyPreset(preset: WorkspacePresetId): void {
    const prev = useWorkspaceStore.getState();
    const nextLayout =
      preset === 'custom'
        ? cloneLayout(prev.savedCustomLayout ?? prev.layout)
        : getPresetLayout(preset);
    useWorkspaceStore.setState({
      activePreset: preset,
      layout: nextLayout,
      openPopover: null,
      palettesHidden: false,
    });
    useUiStore.setState({ isLeftPanelHidden: false, isRightSidebarHidden: false });
    persistCurrentWorkspace();
  },

  resetWorkspace(): void {
    const prev = useWorkspaceStore.getState();
    const basePreset: Exclude<WorkspacePresetId, 'custom'> =
      prev.activePreset === 'custom' ? 'default-illustration' : prev.activePreset;
    const nextLayout = getPresetLayout(basePreset);
    useWorkspaceStore.setState({
      activePreset: basePreset,
      layout: nextLayout,
      openPopover: null,
      palettesHidden: false,
      showStatusBar: true,
      showDocumentTabs: true,
      showCommandBar: true,
    });
    useUiStore.setState({ isLeftPanelHidden: false, isRightSidebarHidden: false });
    persistCurrentWorkspace();
  },

  saveAsCustomPreset(): void {
    const prev = useWorkspaceStore.getState();
    useWorkspaceStore.setState({
      activePreset: 'custom',
      savedCustomLayout: cloneLayout(prev.layout),
    });
    persistCurrentWorkspace();
  },

  movePanel(panelId: DockPanelId, target: MovePanelTarget): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = movePanelInLayout(prev.layout, panelId, target);
      return {
        layout: nextLayout,
        activePreset: 'custom',
        savedCustomLayout: cloneLayout(nextLayout),
        openPopover: null,
      };
    });
    persistCurrentWorkspace();
  },

  setGroupActivePanel(colId: string, groupId: string, panelId: DockPanelId): void {
    useWorkspaceStore.setState((prev) => ({
      layout: setGroupActivePanelInLayout(prev.layout, colId, groupId, panelId),
    }));
    persistCurrentWorkspace();
  },

  toggleGroupCollapsed(colId: string, groupId: string, forceValue?: boolean): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = toggleGroupCollapsedInLayout(prev.layout, colId, groupId, forceValue);
      return {
        layout: nextLayout,
        activePreset: 'custom',
        savedCustomLayout: cloneLayout(nextLayout),
      };
    });
    persistCurrentWorkspace();
  },

  detachPanel(panelId: DockPanelId, options?: DetachPanelOptions): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = detachPanelToFloatingInLayout(prev.layout, panelId, options);
      return {
        layout: nextLayout,
        activePreset: 'custom',
        savedCustomLayout: cloneLayout(nextLayout),
        openPopover: prev.openPopover?.panelId === panelId ? null : prev.openPopover,
      };
    });
    persistCurrentWorkspace();
  },

  dockFloatingPanel(floatingId: string, target?: MovePanelTarget): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = dockFloatingPanelInLayout(prev.layout, floatingId, target);
      if (nextLayout === prev.layout) return prev;
      return {
        layout: nextLayout,
        activePreset: 'custom',
        savedCustomLayout: cloneLayout(nextLayout),
        openPopover: null,
      };
    });
    persistCurrentWorkspace();
  },

  mergePanelIntoFloating(panelId: DockPanelId, targetFloatingId: string): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = mergePanelIntoFloatingInLayout(prev.layout, panelId, targetFloatingId);
      if (nextLayout === prev.layout) return prev;
      return {
        layout: nextLayout,
        activePreset: 'custom',
        savedCustomLayout: cloneLayout(nextLayout),
        openPopover: prev.openPopover?.panelId === panelId ? null : prev.openPopover,
      };
    });
    persistCurrentWorkspace();
  },

  moveFloatingPanel(floatingId: string, x: number, y: number, persist = true): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = moveFloatingPanelInLayout(prev.layout, floatingId, x, y);
      if (nextLayout === prev.layout) return prev;
      return {
        layout: nextLayout,
        savedCustomLayout:
          prev.activePreset === 'custom' ? cloneLayout(nextLayout) : prev.savedCustomLayout,
      };
    });
    if (persist) persistCurrentWorkspace();
  },

  resizeFloatingPanel(
    floatingId: string,
    rect: { x?: number; y?: number; width: number; height: number },
    persist = true
  ): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = resizeFloatingPanelInLayout(prev.layout, floatingId, rect);
      if (nextLayout === prev.layout) return prev;
      return {
        layout: nextLayout,
        savedCustomLayout:
          prev.activePreset === 'custom' ? cloneLayout(nextLayout) : prev.savedCustomLayout,
      };
    });
    if (persist) persistCurrentWorkspace();
  },

  toggleFloatingCollapsed(floatingId: string, forceValue?: boolean): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = toggleFloatingCollapsedInLayout(prev.layout, floatingId, forceValue);
      if (nextLayout === prev.layout) return prev;
      return {
        layout: nextLayout,
        savedCustomLayout:
          prev.activePreset === 'custom' ? cloneLayout(nextLayout) : prev.savedCustomLayout,
      };
    });
    persistCurrentWorkspace();
  },

  setFloatingActivePanel(floatingId: string, panelId: DockPanelId): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = setFloatingActivePanelInLayout(prev.layout, floatingId, panelId);
      if (nextLayout === prev.layout) return prev;
      return {
        layout: nextLayout,
        savedCustomLayout:
          prev.activePreset === 'custom' ? cloneLayout(nextLayout) : prev.savedCustomLayout,
      };
    });
    persistCurrentWorkspace();
  },

  bringFloatingPanelToFront(floatingId: string): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = bringFloatingPanelToFrontInLayout(prev.layout, floatingId);
      if (nextLayout === prev.layout) return prev;
      return { layout: nextLayout };
    });
  },

  closeFloatingPanel(floatingId: string): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = closeFloatingPanelInLayout(prev.layout, floatingId);
      if (nextLayout === prev.layout) return prev;
      return {
        layout: nextLayout,
        activePreset: 'custom',
        savedCustomLayout: cloneLayout(nextLayout),
      };
    });
    persistCurrentWorkspace();
  },

  toggleColumnCollapsed(colId: string, forceValue?: boolean): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = toggleColumnCollapsedInLayout(prev.layout, colId, forceValue);
      return {
        layout: nextLayout,
        activePreset: 'custom',
        savedCustomLayout: cloneLayout(nextLayout),
        openPopover: prev.openPopover?.colId === colId ? null : prev.openPopover,
      };
    });
    persistCurrentWorkspace();
  },

  resizeColumn(colId: string, width: number): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = resizeColumnInLayout(prev.layout, colId, width);
      if (nextLayout === prev.layout) return prev;
      return {
        layout: nextLayout,
        savedCustomLayout:
          prev.activePreset === 'custom' ? cloneLayout(nextLayout) : prev.savedCustomLayout,
      };
    });
    persistCurrentWorkspace();
  },

  resizeGroupSplit(
    colId: string,
    topGroupId: string,
    bottomGroupId: string,
    topRatio: number,
    bottomRatio: number
  ): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = resizeGroupSplitInLayout(
        prev.layout,
        colId,
        topGroupId,
        bottomGroupId,
        topRatio,
        bottomRatio
      );
      return {
        layout: nextLayout,
        savedCustomLayout:
          prev.activePreset === 'custom' ? cloneLayout(nextLayout) : prev.savedCustomLayout,
      };
    });
    persistCurrentWorkspace();
  },

  togglePanelVisibility(panelId: DockPanelId): void {
    useWorkspaceStore.setState((prev) => {
      const nextLayout = togglePanelInLayout(prev.layout, panelId);
      return {
        layout: nextLayout,
        activePreset: 'custom',
        savedCustomLayout: cloneLayout(nextLayout),
        openPopover: prev.openPopover?.panelId === panelId ? null : prev.openPopover,
      };
    });
    persistCurrentWorkspace();
  },

  setPalettesHidden(hidden: boolean): void {
    useWorkspaceStore.setState({ palettesHidden: hidden, openPopover: null });
    useUiStore.setState({ isLeftPanelHidden: hidden, isRightSidebarHidden: hidden });
  },

  togglePalettesHidden(): boolean {
    const next = !useWorkspaceStore.getState().palettesHidden;
    workspaceStoreActions.setPalettesHidden(next);
    return next;
  },

  togglePopover(colId: string, panelId: DockPanelId): void {
    useWorkspaceStore.setState((prev) => {
      if (prev.openPopover && prev.openPopover.colId === colId && prev.openPopover.panelId === panelId) {
        return { openPopover: null };
      }
      return { openPopover: { colId, panelId } };
    });
  },

  closePopover(): void {
    if (useWorkspaceStore.getState().openPopover !== null) {
      useWorkspaceStore.setState({ openPopover: null });
    }
  },

  // Quick Access customization
  addQuickAccessItem(item: QuickAccessItem): void {
    useWorkspaceStore.setState((prev) => ({
      quickAccessItems: [...prev.quickAccessItems, item],
    }));
    persistCurrentWorkspace();
  },

  removeQuickAccessItem(id: string): void {
    useWorkspaceStore.setState((prev) => ({
      quickAccessItems: prev.quickAccessItems.filter((item) => item.id !== id),
    }));
    persistCurrentWorkspace();
  },

  moveQuickAccessItem(id: string, direction: -1 | 1): void {
    useWorkspaceStore.setState((prev) => {
      const idx = prev.quickAccessItems.findIndex((item) => item.id === id);
      const nextIdx = idx + direction;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.quickAccessItems.length) return prev;
      const copy = [...prev.quickAccessItems];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return { quickAccessItems: copy };
    });
    persistCurrentWorkspace();
  },

  setQuickAccessViewMode(mode: QuickAccessViewMode): void {
    useWorkspaceStore.setState({ quickAccessViewMode: mode });
    persistCurrentWorkspace();
  },

  resetQuickAccessItems(): void {
    useWorkspaceStore.setState({
      quickAccessItems: DEFAULT_QUICK_ACCESS_ITEMS.map((x) => ({ ...x })),
    });
    persistCurrentWorkspace();
  },

  // Command Bar customization
  toggleCommandBarItem(commandId: CommandActionId): void {
    useWorkspaceStore.setState((prev) => {
      const exists = prev.commandBarIds.includes(commandId);
      const next = exists
        ? prev.commandBarIds.filter((id) => id !== commandId)
        : [...prev.commandBarIds, commandId];
      return { commandBarIds: next };
    });
    persistCurrentWorkspace();
  },

  moveCommandBarItem(commandId: CommandActionId, direction: -1 | 1): void {
    useWorkspaceStore.setState((prev) => {
      const idx = prev.commandBarIds.indexOf(commandId);
      const nextIdx = idx + direction;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.commandBarIds.length) return prev;
      const copy = [...prev.commandBarIds];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return { commandBarIds: copy };
    });
    persistCurrentWorkspace();
  },

  resetCommandBar(): void {
    useWorkspaceStore.setState({ commandBarIds: [...DEFAULT_COMMAND_BAR_IDS] });
    persistCurrentWorkspace();
  },

  setShowStatusBar(show: boolean): void {
    useWorkspaceStore.setState({ showStatusBar: show });
    persistCurrentWorkspace();
  },

  setShowDocumentTabs(show: boolean): void {
    useWorkspaceStore.setState({ showDocumentTabs: show });
    persistCurrentWorkspace();
  },

  setShowCommandBar(show: boolean): void {
    useWorkspaceStore.setState({ showCommandBar: show });
    persistCurrentWorkspace();
  },

  setNavigatorPreviewMode(mode: NavigatorPreviewMode): void {
    useWorkspaceStore.setState({ navigatorPreviewMode: mode });
    persistCurrentWorkspace();
  },

  cycleNavigatorPreviewMode(): NavigatorPreviewMode {
    const next = nextNavigatorPreviewMode(useWorkspaceStore.getState().navigatorPreviewMode);
    useWorkspaceStore.setState({ navigatorPreviewMode: next });
    persistCurrentWorkspace();
    return next;
  },

  setNavigatorSplitRatio(ratio: number, persist = true): void {
    const clamped = clampNavigatorSplitRatio(ratio);
    useWorkspaceStore.setState({ navigatorSplitRatio: clamped });
    if (persist) persistCurrentWorkspace();
  },

  // Quick-Access Brush Panel customization & persistence
  setQuickBrushPanelVisible(visible: boolean): void {
    useWorkspaceStore.setState((prev) => ({
      quickBrushPanel: { ...prev.quickBrushPanel, visible },
    }));
    persistCurrentWorkspace();
  },

  toggleQuickBrushPanelVisible(): boolean {
    const next = !useWorkspaceStore.getState().quickBrushPanel.visible;
    workspaceStoreActions.setQuickBrushPanelVisible(next);
    return next;
  },

  updateQuickBrushPanelSettings(
    patch: Partial<Omit<QuickBrushPanelState, 'brushIds'>>
  ): void {
    useWorkspaceStore.setState((prev) => {
      const merged: QuickBrushPanelState = {
        ...prev.quickBrushPanel,
        ...patch,
      };
      if (patch.opacity !== undefined) {
        merged.opacity = Math.max(0.4, Math.min(1, Math.round(patch.opacity * 100) / 100));
      }
      if (patch.title !== undefined) {
        merged.title = patch.title.slice(0, 28);
      }
      return { quickBrushPanel: merged };
    });
    persistCurrentWorkspace();
  },

  setQuickBrushPanelPosition(
    position: { x: number; y: number } | null,
    persist = true
  ): void {
    useWorkspaceStore.setState((prev) => ({
      quickBrushPanel: {
        ...prev.quickBrushPanel,
        position: position ? { x: Math.round(position.x), y: Math.round(position.y) } : null,
      },
    }));
    if (persist) persistCurrentWorkspace();
  },

  toggleQuickBrushPanelLocked(): boolean {
    const next = !useWorkspaceStore.getState().quickBrushPanel.locked;
    workspaceStoreActions.updateQuickBrushPanelSettings({ locked: next });
    return next;
  },

  toggleQuickBrushPanelOrientation(): QuickBrushPanelOrientation {
    const current = useWorkspaceStore.getState().quickBrushPanel.orientation;
    const next: QuickBrushPanelOrientation = current === 'vertical' ? 'horizontal' : 'vertical';
    workspaceStoreActions.updateQuickBrushPanelSettings({ orientation: next });
    return next;
  },

  addQuickBrush(presetId: BrushPresetId): boolean {
    const resolved = migrateLegacyPresetId(presetId);
    if (!resolved) return false;
    const existing = useWorkspaceStore.getState().quickBrushPanel.brushIds;
    if (existing.includes(resolved)) return false;
    useWorkspaceStore.setState((prev) => ({
      quickBrushPanel: {
        ...prev.quickBrushPanel,
        brushIds: [...prev.quickBrushPanel.brushIds, resolved],
      },
    }));
    persistCurrentWorkspace();
    return true;
  },

  removeQuickBrush(presetId: BrushPresetId): void {
    const resolved = migrateLegacyPresetId(presetId);
    useWorkspaceStore.setState((prev) => ({
      quickBrushPanel: {
        ...prev.quickBrushPanel,
        brushIds: prev.quickBrushPanel.brushIds.filter(
          (id) => id !== presetId && id !== resolved
        ),
      },
    }));
    persistCurrentWorkspace();
  },

  toggleQuickBrush(presetId: BrushPresetId): boolean {
    const resolved = migrateLegacyPresetId(presetId);
    const existing = useWorkspaceStore.getState().quickBrushPanel.brushIds;
    if (existing.includes(resolved) || existing.includes(presetId)) {
      workspaceStoreActions.removeQuickBrush(resolved);
      return false;
    }
    workspaceStoreActions.addQuickBrush(resolved);
    return true;
  },

  moveQuickBrush(presetId: BrushPresetId, direction: -1 | 1): void {
    const resolved = migrateLegacyPresetId(presetId);
    useWorkspaceStore.setState((prev) => {
      const list = prev.quickBrushPanel.brushIds;
      const idx = list.indexOf(resolved);
      const nextIdx = idx + direction;
      if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return prev;
      const copy = [...list];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return {
        quickBrushPanel: { ...prev.quickBrushPanel, brushIds: copy },
      };
    });
    persistCurrentWorkspace();
  },

  reorderQuickBrush(draggedId: BrushPresetId, targetId: BrushPresetId): void {
    const fromId = migrateLegacyPresetId(draggedId);
    const toId = migrateLegacyPresetId(targetId);
    if (!fromId || !toId || fromId === toId) return;
    useWorkspaceStore.setState((prev) => {
      const list = prev.quickBrushPanel.brushIds;
      const fromIdx = list.indexOf(fromId);
      const toIdx = list.indexOf(toId);
      if (fromIdx < 0 || toIdx < 0) return prev;
      const copy = [...list];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return {
        quickBrushPanel: { ...prev.quickBrushPanel, brushIds: copy },
      };
    });
    persistCurrentWorkspace();
  },

  clearQuickBrushes(): void {
    useWorkspaceStore.setState((prev) => ({
      quickBrushPanel: { ...prev.quickBrushPanel, brushIds: [] },
    }));
    persistCurrentWorkspace();
  },

  resetQuickBrushPanelItems(): void {
    useWorkspaceStore.setState((prev) => ({
      quickBrushPanel: {
        ...prev.quickBrushPanel,
        brushIds: [...DEFAULT_QUICK_BRUSH_IDS],
      },
    }));
    persistCurrentWorkspace();
  },

  resetQuickBrushPanel(): void {
    useWorkspaceStore.setState({
      quickBrushPanel: createDefaultQuickBrushPanelState(),
    });
    persistCurrentWorkspace();
  },
};
