import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Droplets,
  Paintbrush,
  Palette,
  PenTool,
  Pencil,
  Plus,
  Copy,
  Download,
  Trash2,
  Loader2,
  FolderDown,
  FolderPlus,
  Folder,
  ChevronDown,
  ChevronRight,
  Sliders,
  AlertTriangle,
  Star,
  Sparkles,
  Layers,
  MoreHorizontal,
  Keyboard,
  PencilLine,
  ArrowLeft,
  ArrowRight,
  Check,
  X,
  Undo2,
  GripVertical,
} from 'lucide-react';
import {
  BrushCategory,
  BrushPresetId,
  CspBrush,
  DecorationCategory,
  isPaintTool,
} from '../types/editor';
import {
  buildExportableBrush,
  exportBrushToInkbFile,
  importBrushFile,
  isSupportedBrushFileName,
} from '../utils/inkbBrushFormat';
import {
  deleteCustomBrush,
  saveCustomBrush,
} from '../utils/brushStorage';
import {
  ALL_BUILTIN_BRUSHES,
  ALL_BUILTIN_BRUSH_SECTIONS,
  BUILTIN_BRUSHES,
  BUILTIN_BRUSH_SECTIONS,
  DECORATION_BRUSHES,
  DECORATION_BRUSH_SECTIONS,
  DEFAULT_DECORATION_PRESET_ID,
  BuiltinBrushDefinition,
  isDecorationCategory,
  resolveStaticBrushAssetUrl,
} from '../utils/presetBrushes';
import {
  DEFAULT_BRUSH_PRESET_ID,
  migrateLegacyPresetId,
  saveActiveDecorationPresetId,
  saveActivePresetId,
} from '../utils/brushPresetManager';
import {
  useToolStore,
  useUiStore,
  uiStoreActions,
  useWorkspaceStore,
  workspaceStoreActions,
  useSubToolGroupStore,
  subToolGroupStoreActions,
} from '../stores';
import {
  BuiltinTargetGroupId,
  CustomSubToolGroup,
  SUBTOOL_GROUP_COLOR_SWATCHES,
  SubToolGroupIconId,
  getEffectiveBrushGroupId,
  getFactoryGroupIdForBrush,
  getGroupDisplayLabel,
  getOrderedBrushIdsInBuiltinGroup,
  isBuiltinGroupTab,
  isBuiltinTargetGroupId,
  isDecorationCustomGroup,
} from '../utils/subToolGroups';
import { activateSubToolPreset } from '../utils/subToolNavigation';
import {
  DEFAULT_COMMANDS,
  buildSubToolShortcutCommands,
  formatShortcutLabel,
  getSubToolCommandId,
  getSubToolGroupCommandId,
} from '../utils/shortcutManager';
import { SubToolShortcutModal } from './SubToolShortcutModal';

export interface SubToolListProps {
  customBrushes: CspBrush[];
  setCustomBrushes: React.Dispatch<React.SetStateAction<CspBrush[]>>;
}

type BrushPointerDropTarget =
  | { kind: 'create-group' }
  | { kind: 'group-tab'; groupId: string }
  | { kind: 'group-section'; groupId: string }
  | {
      kind: 'brush-row';
      groupId: string;
      targetPresetId: BrushPresetId;
      position: 'before' | 'after';
    }
  | { kind: 'quick-brush-panel' };

interface ActiveBrushPointerDrag {
  presetId: BrushPresetId;
  name: string;
  sourceGroupId: string;
  pointerX: number;
  pointerY: number;
  target: BrushPointerDropTarget | null;
}

interface ActiveGroupTabPointerDrag {
  groupId: string;
  name: string;
  pointerX: number;
  pointerY: number;
  targetGroupId: string | null;
}

function renderBuiltinIcon(icon: BuiltinBrushDefinition['icon']) {
  if (icon === 'pen') return <PenTool className="w-3 h-3 shrink-0 opacity-80" />;
  if (icon === 'pencil') return <Pencil className="w-3 h-3 shrink-0 opacity-80" />;
  if (icon === 'droplets') return <Droplets className="w-3 h-3 shrink-0 text-sky-300/85" />;
  if (icon === 'palette') return <Palette className="w-3 h-3 shrink-0 text-rose-300/85" />;
  if (icon === 'sparkles') return <Sparkles className="w-3 h-3 shrink-0 text-violet-300/85" />;
  return <Paintbrush className="w-3 h-3 shrink-0 opacity-80" />;
}

function renderGroupIcon(icon: SubToolGroupIconId | undefined, color?: string | null) {
  const style = color ? { color } : undefined;
  const cls = 'w-2.5 h-2.5 shrink-0';
  switch (icon) {
    case 'pen':
      return <PenTool className={cls} style={style} />;
    case 'pencil':
      return <Pencil className={cls} style={style} />;
    case 'paintbrush':
      return <Paintbrush className={cls} style={style} />;
    case 'droplets':
      return <Droplets className={cls} style={style} />;
    case 'palette':
      return <Palette className={cls} style={style} />;
    case 'sparkles':
      return <Sparkles className={cls} style={style} />;
    case 'star':
      return <Star className={cls} style={style} />;
    case 'layers':
      return <Layers className={cls} style={style} />;
    case 'folder':
    default:
      return <Folder className={cls} style={style} />;
  }
}

function shortBuiltinTabLabel(id: BrushCategory, fallback: string): string {
  if (id === 'natural-paint') return 'Natural';
  return fallback;
}

function pointInRect(x: number, y: number, rect: DOMRect): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/**
 * Pure hit-test for pointer-driven brush drag-and-drop (works reliably in Tauri 2 WebView2,
 * browsers, mouse, and stylus without HTML5 drag-drop interference).
 */
function detectBrushDropTarget(
  clientX: number,
  clientY: number,
  draggedPresetId: BrushPresetId,
  rootEl: HTMLElement | null
): BrushPointerDropTarget | null {
  if (typeof document === 'undefined') return null;

  // 1. Check floating Quick Brush Panel first (outside SubToolList root)
  const quickPanel = document.querySelector?.('[data-testid="quick-brush-panel"]') as HTMLElement | null;
  if (quickPanel && pointInRect(clientX, clientY, quickPanel.getBoundingClientRect())) {
    return { kind: 'quick-brush-panel' };
  }

  if (!rootEl) return null;

  // 2. Check "+ Group" button directly
  const createBtns = rootEl.querySelectorAll?.('[data-subtool-drop="create-group"]');
  if (createBtns) {
    for (let i = 0; i < createBtns.length; i++) {
      const el = createBtns[i] as HTMLElement;
      if (pointInRect(clientX, clientY, el.getBoundingClientRect())) {
        return { kind: 'create-group' };
      }
    }
  }

  // 3. Check specific group tabs (custom & built-in)
  const tabEls = rootEl.querySelectorAll?.('[data-subtool-drop-tab]');
  if (tabEls) {
    for (let i = 0; i < tabEls.length; i++) {
      const el = tabEls[i] as HTMLElement;
      const gid = el.getAttribute('data-subtool-drop-tab');
      if (gid && pointInRect(clientX, clientY, el.getBoundingClientRect())) {
        return { kind: 'group-tab', groupId: gid };
      }
    }
  }

  // 4. Empty space on the tab bar -> CSP drag-to-create new group!
  const tabBar = rootEl.querySelector?.(
    '[data-testid="subtool-group-tab-bar"], [data-testid="subtool-decoration-tab-bar"]'
  ) as HTMLElement | null;
  if (tabBar && pointInRect(clientX, clientY, tabBar.getBoundingClientRect())) {
    return { kind: 'create-group' };
  }

  // 5. Check individual brush rows for precise before/after insertion
  const rowEls = rootEl.querySelectorAll?.('[data-subtool-drop-row]');
  if (rowEls) {
    for (let i = 0; i < rowEls.length; i++) {
      const el = rowEls[i] as HTMLElement;
      const rect = el.getBoundingClientRect();
      if (!pointInRect(clientX, clientY, rect)) continue;
      const raw = el.getAttribute('data-subtool-drop-row');
      if (!raw) continue;
      const sep = raw.indexOf('|');
      if (sep < 0) continue;
      const groupId = raw.slice(0, sep);
      const targetPresetId = raw.slice(sep + 1);
      if (targetPresetId === draggedPresetId) {
        return { kind: 'group-section', groupId };
      }
      const midY = rect.top + rect.height / 2;
      return {
        kind: 'brush-row',
        groupId,
        targetPresetId,
        position: clientY < midY ? 'before' : 'after',
      };
    }
  }

  // 6. Check group section containers (headers, empty zones, bottom padding)
  const secEls = rootEl.querySelectorAll?.('[data-subtool-drop-section]');
  if (secEls) {
    for (let i = 0; i < secEls.length; i++) {
      const el = secEls[i] as HTMLElement;
      const gid = el.getAttribute('data-subtool-drop-section');
      if (gid && pointInRect(clientX, clientY, el.getBoundingClientRect())) {
        return { kind: 'group-section', groupId: gid };
      }
    }
  }

  return null;
}

function detectCustomGroupTabDropTarget(
  clientX: number,
  clientY: number,
  draggedGroupId: string,
  rootEl: HTMLElement | null
): string | null {
  if (!rootEl) return null;
  const tabEls = rootEl.querySelectorAll?.('[data-subtool-custom-tab]');
  if (!tabEls) return null;
  for (let i = 0; i < tabEls.length; i++) {
    const el = tabEls[i] as HTMLElement;
    const gid = el.getAttribute('data-subtool-custom-tab');
    if (gid && gid !== draggedGroupId && pointInRect(clientX, clientY, el.getBoundingClientRect())) {
      return gid;
    }
  }
  return null;
}

export const SubToolList: React.FC<SubToolListProps> = React.memo(
  ({ customBrushes, setCustomBrushes }) => {
    const currentTool = useToolStore((s) => s.tool);
    const activePreset = useToolStore((s) => s.activePresetId);
    const quickBrushIds = useWorkspaceStore((s) => s.quickBrushPanel.brushIds);
    const quickBrushVisible = useWorkspaceStore((s) => s.quickBrushPanel.visible);
    const customGroups = useSubToolGroupStore((s) => s.groups);
    const activeTab = useSubToolGroupStore((s) => s.activeTab);
    const activeDecorationTab = useSubToolGroupStore((s) => s.activeDecorationTab);
    const brushGroupOverrides = useSubToolGroupStore((s) => s.brushGroupOverrides);
    const builtinGroupOrders = useSubToolGroupStore((s) => s.builtinGroupOrders);
    const appSettings = useUiStore((s) => s.appSettings);
    const shortcuts = appSettings.shortcuts;
    const isDecorationMode = currentTool === 'decoration';

    const quickBrushSet = useMemo(
      () => new Set(quickBrushIds.map((id) => migrateLegacyPresetId(id))),
      [quickBrushIds]
    );

    const builtinById = useMemo(
      () => new Map<string, BuiltinBrushDefinition>(ALL_BUILTIN_BRUSHES.map((b) => [b.id, b])),
      []
    );

    const customById = useMemo(
      () => new Map<string, CspBrush>(customBrushes.map((b) => [b.id, b])),
      [customBrushes]
    );

    const allShortcutCommands = useMemo(
      () => [...DEFAULT_COMMANDS, ...buildSubToolShortcutCommands(customBrushes, customGroups)],
      [customBrushes, customGroups]
    );

    const [isImportingSut, setIsImportingSut] = useState(false);
    const [isDraggingFileOver, setIsDraggingFileOver] = useState(false);
    const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
    const [isCreatingGroup, setIsCreatingGroup] = useState(false);
    const [newGroupName, setNewGroupName] = useState('');
    const [newGroupColor, setNewGroupColor] = useState<string | null>('#818cf8');
    const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
    const [renameDraft, setRenameDraft] = useState('');
    const [addBrushesGroupId, setAddBrushesGroupId] = useState<string | null>(null);

    // Pointer-event drag-and-drop state (works natively in Tauri 2 WebView2 & browsers)
    const [activeBrushDrag, setActiveBrushDrag] = useState<ActiveBrushPointerDrag | null>(null);
    const [activeGroupDrag, setActiveGroupDrag] = useState<ActiveGroupTabPointerDrag | null>(null);
    const suppressNextClickRef = useRef(false);

    const [brushContextMenu, setBrushContextMenu] = useState<{
      presetId: BrushPresetId;
      name: string;
      isCustom: boolean;
      customBrush?: CspBrush;
      x: number;
      y: number;
    } | null>(null);

    const [groupContextMenu, setGroupContextMenu] = useState<{
      group: CustomSubToolGroup;
      index: number;
      x: number;
      y: number;
    } | null>(null);

    const [shortcutModalTarget, setShortcutModalTarget] = useState<{
      commandId: string;
      label: string;
      kind: 'subtool' | 'group';
    } | null>(null);

    const rootRef = useRef<HTMLDivElement>(null);
    const scrollListRef = useRef<HTMLDivElement>(null);
    const sutInputRef = useRef<HTMLInputElement>(null);
    const contextMenuRef = useRef<HTMLDivElement>(null);

    // Keep latest data accessible inside window pointer drag listeners
    const customGroupsRef = useRef(customGroups);
    customGroupsRef.current = customGroups;
    const customBrushesRef = useRef(customBrushes);
    customBrushesRef.current = customBrushes;

    // Close context menus on outside click or Escape
    useEffect(() => {
      if (!brushContextMenu && !groupContextMenu) return;
      const handleOutside = (e: MouseEvent) => {
        if (contextMenuRef.current?.contains(e.target as Node)) return;
        setBrushContextMenu(null);
        setGroupContextMenu(null);
      };
      const handleKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setBrushContextMenu(null);
          setGroupContextMenu(null);
        }
      };
      window.addEventListener('mousedown', handleOutside);
      window.addEventListener('keydown', handleKey);
      return () => {
        window.removeEventListener('mousedown', handleOutside);
        window.removeEventListener('keydown', handleKey);
      };
    }, [brushContextMenu, groupContextMenu]);

    const brushCustomGroups = useMemo(
      () => customGroups.filter((g) => !isDecorationCustomGroup(g)),
      [customGroups]
    );
    const decorationCustomGroups = useMemo(
      () => customGroups.filter((g) => isDecorationCustomGroup(g)),
      [customGroups]
    );
    const scopedCustomGroups = isDecorationMode ? decorationCustomGroups : brushCustomGroups;

    // Ensure activeTab remains valid if a custom group was deleted externally
    const effectiveActiveTab = useMemo(() => {
      if (activeTab === 'all' || activeTab === 'custom' || isBuiltinGroupTab(activeTab)) {
        return activeTab;
      }
      return brushCustomGroups.some((g) => g.id === activeTab) ? activeTab : 'all';
    }, [activeTab, brushCustomGroups]);

    const effectiveActiveDecorationTab = useMemo(() => {
      if (activeDecorationTab === 'all' || isDecorationCategory(activeDecorationTab)) {
        return activeDecorationTab;
      }
      return decorationCustomGroups.some((g) => g.id === activeDecorationTab)
        ? activeDecorationTab
        : 'all';
    }, [activeDecorationTab, decorationCustomGroups]);

    const activeCustomGroup = useMemo(() => {
      const targetTab = isDecorationMode ? effectiveActiveDecorationTab : effectiveActiveTab;
      return scopedCustomGroups.find((g) => g.id === targetTab) ?? null;
    }, [isDecorationMode, effectiveActiveDecorationTab, effectiveActiveTab, scopedCustomGroups]);

    const builtinGroupMemberIds = useMemo(() => {
      const map: Record<BuiltinTargetGroupId, BrushPresetId[]> = {
        pen: [],
        sketch: [],
        brush: [],
        blend: [],
        'natural-paint': [],
        'deco-background': [],
        'deco-clothing': [],
        'deco-effect': [],
        custom: [],
      };
      for (const sec of ALL_BUILTIN_BRUSH_SECTIONS) {
        map[sec.id] = getOrderedBrushIdsInBuiltinGroup(
          sec.id,
          customGroups,
          customBrushes,
          brushGroupOverrides,
          builtinGroupOrders
        );
      }
      map.custom = getOrderedBrushIdsInBuiltinGroup(
        'custom',
        customGroups,
        customBrushes,
        brushGroupOverrides,
        builtinGroupOrders
      );
      return map;
    }, [customGroups, customBrushes, brushGroupOverrides, builtinGroupOrders]);

    const builtinGroupMemberIdsRef = useRef(builtinGroupMemberIds);
    builtinGroupMemberIdsRef.current = builtinGroupMemberIds;

    const handleTogglePinToQuickPanel = (
      presetId: BrushPresetId,
      brushName: string,
      e?: React.MouseEvent
    ) => {
      e?.stopPropagation();
      const added = workspaceStoreActions.toggleQuickBrush(presetId);
      if (added && !useWorkspaceStore.getState().quickBrushPanel.visible) {
        workspaceStoreActions.setQuickBrushPanelVisible(true);
      }
      uiStoreActions.showToast(
        added
          ? `Added "${brushName}" to Quick Brush Panel`
          : `Removed "${brushName}" from Quick Brush Panel`
      );
    };

    const toggleSection = (key: string) => {
      setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    const handleSelectBrushPreset = (presetId: BrushPresetId) => {
      activateSubToolPreset(presetId, customBrushes);
    };

    const updateShortcutOverride = (
      commandId: string,
      shortcut: string | null,
      clearConflictIds?: string[]
    ) => {
      const latest = useUiStore.getState().appSettings;
      const nextShortcuts = { ...latest.shortcuts };
      if (clearConflictIds) {
        for (const cid of clearConflictIds) {
          nextShortcuts[cid] = '';
        }
      }
      if (shortcut === null) {
        delete nextShortcuts[commandId];
      } else {
        nextShortcuts[commandId] = shortcut;
      }
      uiStoreActions.updateAppSettings({ ...latest, shortcuts: nextShortcuts });
      if (shortcut) {
        uiStoreActions.showToast(`Shortcut assigned: ${formatShortcutLabel(shortcut)}`);
      } else {
        uiStoreActions.showToast('Shortcut cleared');
      }
    };

    const removeOrphanShortcut = (commandId: string) => {
      const latest = useUiStore.getState().appSettings;
      if (Object.prototype.hasOwnProperty.call(latest.shortcuts, commandId)) {
        const nextShortcuts = { ...latest.shortcuts };
        delete nextShortcuts[commandId];
        uiStoreActions.updateAppSettings({ ...latest, shortcuts: nextShortcuts });
      }
    };

    const handleImportBrush = async (file: File) => {
      setIsImportingSut(true);
      try {
        const parsedBrush = await importBrushFile(file);
        setCustomBrushes((prev) => [
          parsedBrush,
          ...prev.filter(
            (b) =>
              b.name.toLowerCase() !== parsedBrush.name.toLowerCase() && b.id !== parsedBrush.id
          ),
        ]);
        if (isDecorationMode) {
          if (activeCustomGroup) {
            subToolGroupStoreActions.moveBrushToGroup(parsedBrush.id, activeCustomGroup.id);
          } else {
            const targetDecoGroup = isDecorationCategory(effectiveActiveDecorationTab)
              ? effectiveActiveDecorationTab
              : 'deco-effect';
            subToolGroupStoreActions.moveBrushToGroup(parsedBrush.id, targetDecoGroup);
          }
          saveActiveDecorationPresetId(parsedBrush.id);
        } else if (activeCustomGroup) {
          subToolGroupStoreActions.moveBrushToGroup(parsedBrush.id, activeCustomGroup.id);
          saveActivePresetId(parsedBrush.id);
        } else if (isBuiltinGroupTab(effectiveActiveTab)) {
          subToolGroupStoreActions.moveBrushToGroup(parsedBrush.id, effectiveActiveTab);
          saveActivePresetId(parsedBrush.id);
        } else {
          saveActivePresetId(parsedBrush.id);
        }
        if (parsedBrush.importWarnings && parsedBrush.importWarnings.length > 0) {
          const count = parsedBrush.importWarnings.length;
          const first = parsedBrush.importWarnings[0];
          uiStoreActions.showToast(
            count === 1
              ? `Imported "${parsedBrush.name}" (Notice: ${first})`
              : `Imported "${parsedBrush.name}" with ${count} CSP import notices — check inspector`
          );
        } else {
          uiStoreActions.showToast(
            activeCustomGroup
              ? `Imported "${parsedBrush.name}" into "${activeCustomGroup.name}"`
              : `Imported brush "${parsedBrush.name}"`
          );
        }
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'Failed to import brush file.';
        void uiStoreActions.alertDialog({
          title: 'Brush Import Failed',
          message: msg,
        });
      } finally {
        setIsImportingSut(false);
      }
    };

    const handleExportBrush = async (presetId: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      try {
        const liveSettings = useToolStore.getState().brushSettings;
        const brush = buildExportableBrush(presetId, customBrushes, liveSettings);
        await exportBrushToInkbFile(brush);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to export brush.';
        void uiStoreActions.alertDialog({
          title: 'Brush Export Failed',
          message: msg,
        });
      }
    };

    const handleDeleteCustomBrush = async (e: React.MouseEvent | undefined, brush: CspBrush) => {
      e?.stopPropagation();
      const subtitle = brush.badge
        ? `${brush.badge} brush`
        : 'Imported custom brush';
      const confirmed = await uiStoreActions.confirmDialog({
        variant: 'danger',
        title: 'Delete Brush',
        message: 'Are you sure you want to delete this brush?',
        detail: 'This permanently removes the brush from your library and cannot be undone.',
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
        preview: {
          imageUrl: brush.tipDataUrl,
          title: brush.name,
          subtitle,
        },
      });
      if (confirmed) {
        await deleteCustomBrush(brush.id);
        workspaceStoreActions.removeQuickBrush(brush.id);
        subToolGroupStoreActions.removeBrushFromAllGroups(brush.id);
        removeOrphanShortcut(getSubToolCommandId(brush.id));
        setCustomBrushes((prev) => prev.filter((b) => b.id !== brush.id));
        if (activePreset === brush.id) {
          handleSelectBrushPreset(
            isDecorationMode ? DEFAULT_DECORATION_PRESET_ID : DEFAULT_BRUSH_PRESET_ID
          );
        }
      }
    };

    const handleCreateNewBrush = async () => {
      const id = `inkb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const base = buildExportableBrush('impasto-bristle-oil', customBrushes);
      const targetCategory: BrushCategory = isDecorationMode
        ? isDecorationCategory(effectiveActiveDecorationTab)
          ? effectiveActiveDecorationTab
          : 'deco-effect'
        : 'natural-paint';
      const newBrush: CspBrush = {
        ...base,
        id,
        name: isDecorationMode ? 'New Decoration Brush' : 'New Natural Brush',
        category: targetCategory,
        badge: isDecorationMode ? 'Decoration' : 'Studio',
        importedAt: Date.now(),
      };
      await saveCustomBrush(newBrush);
      setCustomBrushes((prev) => [newBrush, ...prev]);
      if (isDecorationMode) {
        subToolGroupStoreActions.moveBrushToGroup(
          newBrush.id,
          activeCustomGroup ? activeCustomGroup.id : targetCategory
        );
      } else if (activeCustomGroup) {
        subToolGroupStoreActions.moveBrushToGroup(newBrush.id, activeCustomGroup.id);
      } else if (isBuiltinGroupTab(effectiveActiveTab)) {
        subToolGroupStoreActions.moveBrushToGroup(newBrush.id, effectiveActiveTab);
      }
      activateSubToolPreset(newBrush.id, [newBrush, ...customBrushes]);
      uiStoreActions.setBrushStudioModalOpen(true);
    };

    const handleDuplicateActiveBrush = async (sourcePresetId?: BrushPresetId) => {
      const sourceId = sourcePresetId || activePreset || DEFAULT_BRUSH_PRESET_ID;
      const liveSettings = useToolStore.getState().brushSettings;
      const exported = buildExportableBrush(sourceId, customBrushes, liveSettings);
      const id = `inkb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const dupBrush: CspBrush = {
        ...exported,
        id,
        name: `${exported.name} Copy`,
        badge: 'Studio',
        importedAt: Date.now(),
      };
      await saveCustomBrush(dupBrush);
      const nextList = [dupBrush, ...customBrushes];
      setCustomBrushes(nextList);
      const ownerGroupId = getEffectiveBrushGroupId(
        sourceId,
        customGroups,
        brushGroupOverrides,
        customBrushes
      );
      if (ownerGroupId && ownerGroupId !== 'custom') {
        subToolGroupStoreActions.moveBrushToGroup(dupBrush.id, ownerGroupId);
      }
      activateSubToolPreset(dupBrush.id, nextList);
      uiStoreActions.setBrushStudioModalOpen(true);
    };

    const handleCommitCreateGroup = () => {
      const created = subToolGroupStoreActions.createGroup({
        name: newGroupName.trim() || `Custom Group ${scopedCustomGroups.length + 1}`,
        color: newGroupColor,
        toolScope: isDecorationMode ? 'decoration' : 'brush',
        selectTab: true,
      });
      setIsCreatingGroup(false);
      setNewGroupName('');
      uiStoreActions.showToast(`Created Sub Tool group "${created.name}"`);
    };

    const handleCreateGroupFromBrush = useCallback((presetId: BrushPresetId, brushName: string) => {
      const decoScope = useToolStore.getState().tool === 'decoration';
      const existingCount = useSubToolGroupStore
        .getState()
        .groups.filter((g) => (decoScope ? isDecorationCustomGroup(g) : !isDecorationCustomGroup(g)))
        .length;
      const created = subToolGroupStoreActions.createGroup({
        name: `Custom Group ${existingCount + 1}`,
        color: '#818cf8',
        toolScope: decoScope ? 'decoration' : 'brush',
        initialBrushIds: [presetId],
        selectTab: true,
      });
      setRenamingGroupId(created.id);
      setRenameDraft(created.name);
      uiStoreActions.showToast(`Created "${created.name}" with "${brushName}"`);
    }, []);

    const handleDeleteCustomGroup = async (group: CustomSubToolGroup) => {
      const confirmed = await uiStoreActions.confirmDialog({
        variant: 'danger',
        title: 'Delete Sub Tool Group',
        message: `Delete custom group "${group.name}"?`,
        detail:
          group.brushIds.length > 0
            ? `Its ${group.brushIds.length} sub tool${group.brushIds.length === 1 ? '' : 's'} will safely return to their default sections.`
            : 'This removes the empty custom Sub Tool group.',
        confirmLabel: 'Delete Group',
        cancelLabel: 'Cancel',
      });
      if (confirmed) {
        subToolGroupStoreActions.deleteGroup(group.id);
        removeOrphanShortcut(getSubToolGroupCommandId(group.id));
        if (addBrushesGroupId === group.id) setAddBrushesGroupId(null);
        uiStoreActions.showToast(`Deleted group "${group.name}"`);
      }
    };

    const handleCommitRenameGroup = (groupId: string) => {
      const trimmed = renameDraft.trim();
      if (trimmed) {
        subToolGroupStoreActions.renameGroup(groupId, trimmed);
      }
      setRenamingGroupId(null);
      setRenameDraft('');
    };

    const openBrushMenu = (
      e: React.MouseEvent,
      presetId: BrushPresetId,
      name: string,
      customBrush?: CspBrush
    ) => {
      e.preventDefault();
      e.stopPropagation();
      setGroupContextMenu(null);
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      setBrushContextMenu({
        presetId,
        name,
        isCustom: Boolean(customBrush),
        customBrush,
        x: Math.max(8, Math.min(vw - 216, e.clientX)),
        y: Math.max(40, Math.min(vh - 340, e.clientY)),
      });
    };

    const openGroupMenu = (e: React.MouseEvent, group: CustomSubToolGroup, index: number) => {
      e.preventDefault();
      e.stopPropagation();
      setBrushContextMenu(null);
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      setGroupContextMenu({
        group,
        index,
        x: Math.max(8, Math.min(vw - 196, e.clientX)),
        y: Math.max(40, Math.min(vh - 240, e.clientY)),
      });
    };

    // Unified Pointer-Event Drag for Brush Rows (works in Tauri 2 Windows WebView2 + Browser + Stylus!)
    const startBrushPointerDrag = useCallback(
      (
        e: React.PointerEvent<HTMLDivElement>,
        presetId: BrushPresetId,
        name: string,
        sourceGroupId: string
      ) => {
        if (e.button !== 0) return;
        // Never hijack clicks on inner action buttons (Pin star, menu, export, delete)
        if ((e.target as HTMLElement | null)?.closest?.('button, input')) return;

        const startX = e.clientX;
        const startY = e.clientY;
        let isDragging = false;
        let latestTarget: BrushPointerDropTarget | null = null;

        const cleanup = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onCancel);
          window.removeEventListener('keydown', onKeyDown);
          if (typeof document !== 'undefined' && document.body?.style) {
            document.body.style.cursor = '';
          }
          setActiveBrushDrag(null);
        };

        const onKeyDown = (ev: KeyboardEvent) => {
          if (ev.key === 'Escape' && isDragging) {
            ev.preventDefault();
            ev.stopPropagation();
            cleanup();
          }
        };

        const onMove = (ev: PointerEvent) => {
          const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (!isDragging) {
            if (dist < 6) return;
            isDragging = true;
            setBrushContextMenu(null);
            setGroupContextMenu(null);
            if (typeof document !== 'undefined' && document.body?.style) {
              document.body.style.cursor = 'grabbing';
            }
          }

          // Gentle auto-scroll near top/bottom of SubToolList scroll area
          const scrollEl = scrollListRef.current;
          if (scrollEl) {
            const sr = scrollEl.getBoundingClientRect();
            if (ev.clientX >= sr.left && ev.clientX <= sr.right) {
              if (ev.clientY >= sr.top && ev.clientY < sr.top + 22) {
                scrollEl.scrollTop -= 8;
              } else if (ev.clientY <= sr.bottom && ev.clientY > sr.bottom - 22) {
                scrollEl.scrollTop += 8;
              }
            }
          }

          latestTarget = detectBrushDropTarget(ev.clientX, ev.clientY, presetId, rootRef.current);
          setActiveBrushDrag({
            presetId,
            name,
            sourceGroupId,
            pointerX: ev.clientX,
            pointerY: ev.clientY,
            target: latestTarget,
          });
        };

        const onCancel = () => {
          cleanup();
        };

        const onUp = () => {
          const wasDragging = isDragging;
          const finalTarget = latestTarget;
          cleanup();
          if (!wasDragging) return;

          // Suppress the synthetic trailing click right after drag release
          suppressNextClickRef.current = true;
          setTimeout(() => {
            suppressNextClickRef.current = false;
          }, 0);

          if (!finalTarget) return;

          if (finalTarget.kind === 'create-group') {
            handleCreateGroupFromBrush(presetId, name);
            return;
          }

          if (finalTarget.kind === 'quick-brush-panel') {
            const added = workspaceStoreActions.addQuickBrush(presetId);
            uiStoreActions.showToast(
              added ? `Added "${name}" to Quick Brushes` : `"${name}" is already in Quick Brushes`
            );
            return;
          }

          if (finalTarget.kind === 'brush-row') {
            const visibleIds = isBuiltinTargetGroupId(finalTarget.groupId)
              ? builtinGroupMemberIdsRef.current[finalTarget.groupId]
              : undefined;
            subToolGroupStoreActions.reorderBrushInGroup(
              finalTarget.groupId,
              presetId,
              finalTarget.targetPresetId,
              finalTarget.position,
              visibleIds
            );
            if (finalTarget.groupId !== sourceGroupId) {
              const targetLabel = getGroupDisplayLabel(
                finalTarget.groupId,
                customGroupsRef.current
              );
              uiStoreActions.showToast(`Moved "${name}" to "${targetLabel}"`);
            }
            return;
          }

          if (finalTarget.kind === 'group-tab' || finalTarget.kind === 'group-section') {
            if (finalTarget.groupId === sourceGroupId) return;
            const visibleIds = isBuiltinTargetGroupId(finalTarget.groupId)
              ? builtinGroupMemberIdsRef.current[finalTarget.groupId]
              : undefined;
            const moved = subToolGroupStoreActions.moveBrushToGroup(
              presetId,
              finalTarget.groupId,
              undefined,
              visibleIds
            );
            if (moved) {
              const targetLabel = getGroupDisplayLabel(
                finalTarget.groupId,
                customGroupsRef.current
              );
              uiStoreActions.showToast(`Moved "${name}" to "${targetLabel}"`);
            }
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        window.addEventListener('keydown', onKeyDown);
      },
      [handleCreateGroupFromBrush]
    );

    // Unified Pointer-Event Drag for Reordering Custom Group Tabs
    const startCustomGroupTabDrag = useCallback(
      (e: React.PointerEvent<HTMLButtonElement>, group: CustomSubToolGroup) => {
        if (e.button !== 0) return;
        const startX = e.clientX;
        const startY = e.clientY;
        let isDragging = false;
        let latestTargetGroupId: string | null = null;

        const cleanup = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onCancel);
          window.removeEventListener('keydown', onKeyDown);
          setActiveGroupDrag(null);
        };

        const onKeyDown = (ev: KeyboardEvent) => {
          if (ev.key === 'Escape' && isDragging) {
            ev.preventDefault();
            cleanup();
          }
        };

        const onMove = (ev: PointerEvent) => {
          if (!isDragging) {
            if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
            isDragging = true;
          }
          latestTargetGroupId = detectCustomGroupTabDropTarget(
            ev.clientX,
            ev.clientY,
            group.id,
            rootRef.current
          );
          setActiveGroupDrag({
            groupId: group.id,
            name: group.name,
            pointerX: ev.clientX,
            pointerY: ev.clientY,
            targetGroupId: latestTargetGroupId,
          });
        };

        const onCancel = () => cleanup();

        const onUp = () => {
          const wasDragging = isDragging;
          const targetId = latestTargetGroupId;
          cleanup();
          if (!wasDragging) return;
          suppressNextClickRef.current = true;
          setTimeout(() => {
            suppressNextClickRef.current = false;
          }, 0);
          if (targetId && targetId !== group.id) {
            subToolGroupStoreActions.reorderGroup(group.id, targetId);
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        window.addEventListener('keydown', onKeyDown);
      },
      []
    );

    const resolveMemberEntry = (
      presetId: BrushPresetId
    ): { id: BrushPresetId; builtin?: BuiltinBrushDefinition; custom?: CspBrush } | null => {
      const custom = customById.get(presetId);
      if (custom) return { id: custom.id, custom };
      const norm = migrateLegacyPresetId(presetId);
      const builtin = builtinById.get(norm);
      if (builtin) return { id: builtin.id, builtin };
      return null;
    };

    const renderBrushRow = (
      presetId: BrushPresetId,
      options: {
        builtin?: BuiltinBrushDefinition;
        custom?: CspBrush;
        ownerGroupId: string;
      }
    ) => {
      const { builtin, custom, ownerGroupId } = options;
      const name = custom ? custom.name : builtin ? builtin.name : presetId;
      const isSelected =
        isPaintTool(currentTool) &&
        (activePreset === presetId ||
          (!activePreset &&
            presetId ===
              (isDecorationMode ? DEFAULT_DECORATION_PRESET_ID : DEFAULT_BRUSH_PRESET_ID)));
      const isPinned = quickBrushSet.has(migrateLegacyPresetId(presetId));
      const boundShortcut = shortcuts[getSubToolCommandId(presetId)] || '';

      const isBeingDragged = activeBrushDrag?.presetId === presetId;
      const dropRowMatch =
        activeBrushDrag?.target?.kind === 'brush-row' &&
        activeBrushDrag.target.groupId === ownerGroupId &&
        activeBrushDrag.target.targetPresetId === presetId
          ? activeBrushDrag.target.position
          : null;

      return (
        <div
          key={presetId}
          data-testid={`subtool-row-${presetId}`}
          data-subtool-drop-row={`${ownerGroupId}|${presetId}`}
          onPointerDown={(e) => startBrushPointerDrag(e, presetId, name, ownerGroupId)}
          onClick={() => {
            if (suppressNextClickRef.current) return;
            handleSelectBrushPreset(presetId);
          }}
          onContextMenu={(e) => openBrushMenu(e, presetId, name, custom)}
          title={
            builtin
              ? `${builtin.name} - ${builtin.desc}${boundShortcut ? ` (${formatShortcutLabel(boundShortcut)})` : ''} — Drag to move or reorder`
              : `${name}${boundShortcut ? ` (${formatShortcutLabel(boundShortcut)})` : ''} — Drag to move or reorder`
          }
          className={`relative group w-full flex items-center gap-1.5 px-2 py-1 rounded text-left transition-colors cursor-pointer select-none ${
            isBeingDragged
              ? 'opacity-40 bg-[#2c2c2c]/60'
              : isSelected
                ? 'bg-[#2c2c2c] text-[#e5e5e5] font-medium'
                : 'text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#2c2c2c]/60'
          }`}
        >
          {/* Crisp CSP-style insertion indicator bar */}
          {dropRowMatch === 'before' && (
            <div
              data-testid={`subtool-drop-indicator-before-${presetId}`}
              className="pointer-events-none absolute left-1 right-1 -top-[1px] h-[2px] rounded-full bg-[var(--accent)] z-20"
            />
          )}
          {dropRowMatch === 'after' && (
            <div
              data-testid={`subtool-drop-indicator-after-${presetId}`}
              className="pointer-events-none absolute left-1 right-1 -bottom-[1px] h-[2px] rounded-full bg-[var(--accent)] z-20"
            />
          )}

          {custom ? (
            custom.tipDataUrl ? (
              <img
                src={custom.tipDataUrl}
                alt=""
                draggable={false}
                className="w-3 h-3 object-contain shrink-0 brightness-125 pointer-events-none"
              />
            ) : (
              <Paintbrush className="w-3 h-3 shrink-0 opacity-70" />
            )
          ) : builtin ? (
            builtin.staticTips && builtin.staticTips.length > 0 ? (
              <img
                src={resolveStaticBrushAssetUrl(builtin.staticTips[0].assetPath)}
                alt=""
                draggable={false}
                className="w-3.5 h-3.5 object-contain shrink-0 brightness-110 pointer-events-none"
              />
            ) : (
              renderBuiltinIcon(builtin.icon)
            )
          ) : (
            <Paintbrush className="w-3 h-3 shrink-0 opacity-70" />
          )}

          <span className="text-[11px] truncate leading-tight flex-1">{name}</span>

          {custom?.importWarnings && custom.importWarnings.length > 0 && (
            <span
              title={custom.importWarnings.join('\n')}
              className="text-amber-400 shrink-0"
              aria-label="Import warning"
            >
              <AlertTriangle className="w-2.5 h-2.5" />
            </span>
          )}

          {boundShortcut && (
            <span
              data-testid={`subtool-shortcut-badge-${presetId}`}
              className="text-[8.5px] font-mono px-1 py-px rounded bg-[#161616] text-[var(--accent)] border border-white/[0.08] shrink-0"
              title={`Shortcut: ${formatShortcutLabel(boundShortcut)}`}
            >
              {formatShortcutLabel(boundShortcut)}
            </span>
          )}

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              data-testid={`subtool-quick-pin-${presetId}`}
              onClick={(e) => handleTogglePinToQuickPanel(presetId, name, e)}
              title={
                isPinned
                  ? `Remove ${name} from Quick Brush Panel`
                  : `Add ${name} to Quick Brush Panel`
              }
              aria-label={
                isPinned
                  ? `Remove ${name} from Quick Brush Panel`
                  : `Add ${name} to Quick Brush Panel`
              }
              aria-pressed={isPinned}
              className={`shrink-0 cursor-pointer transition-opacity ${
                isPinned
                  ? 'opacity-95 text-amber-300 hover:text-amber-200'
                  : 'opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#8a8a8a] hover:text-amber-300'
              }`}
            >
              <Star className="w-2.5 h-2.5" fill={isPinned ? 'currentColor' : 'none'} />
            </button>
            <button
              type="button"
              data-testid={`subtool-menu-btn-${presetId}`}
              onClick={(e) => openBrushMenu(e, presetId, name, custom)}
              title={`Sub Tool options for ${name} (move group, shortcut, export)`}
              aria-label={`Options for ${name}`}
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#8a8a8a] hover:text-[#e5e5e5] shrink-0 cursor-pointer"
            >
              <MoreHorizontal className="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              onClick={(e) => handleExportBrush(presetId, e)}
              title={`Export ${name} (.inkb)`}
              className="opacity-0 group-hover:opacity-100 text-[#8a8a8a] hover:text-[#e5e5e5] shrink-0 cursor-pointer"
            >
              <Download className="w-2.5 h-2.5" />
            </button>
            {custom && (
              <button
                type="button"
                onClick={(e) => void handleDeleteCustomBrush(e, custom)}
                title="Delete brush"
                className="opacity-0 group-hover:opacity-100 text-[#8a8a8a] hover:text-red-400 shrink-0 cursor-pointer"
              >
                <Trash2 className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        </div>
      );
    };

    const renderCustomGroupSection = (
      group: CustomSubToolGroup,
      groupIndex: number,
      isFocusedSingleView: boolean
    ) => {
      const sectionKey = `custom-group:${group.id}`;
      const isCollapsed = !isFocusedSingleView && Boolean(collapsedSections[sectionKey]);
      const groupShortcut = shortcuts[getSubToolGroupCommandId(group.id)] || '';
      const isRenaming = renamingGroupId === group.id;
      const isAddingBrushes = addBrushesGroupId === group.id;
      const isSectionHighlighted =
        activeBrushDrag?.target?.kind === 'group-section' &&
        activeBrushDrag.target.groupId === group.id;

      const resolvedMembers = group.brushIds
        .map((bid) => resolveMemberEntry(bid))
        .filter((x): x is NonNullable<typeof x> => x !== null);

      return (
        <div
          key={group.id}
          data-testid={`subtool-custom-group-section-${group.id}`}
          data-subtool-drop-section={group.id}
          className={`space-y-0.5 rounded transition-colors ${
            isSectionHighlighted
              ? 'bg-[var(--accent-subtle)] ring-1 ring-[var(--accent)] p-0.5'
              : ''
          }`}
        >
          {/* Custom Group Header */}
          <div className="group/grp flex items-center justify-between gap-1 px-1 py-0.5">
            {isRenaming ? (
              <div className="flex items-center gap-1 flex-1 min-w-0">
                <input
                  type="text"
                  data-testid={`subtool-group-rename-input-${group.id}`}
                  autoFocus
                  value={renameDraft}
                  maxLength={32}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCommitRenameGroup(group.id);
                    if (e.key === 'Escape') {
                      setRenamingGroupId(null);
                      setRenameDraft('');
                    }
                  }}
                  onBlur={() => handleCommitRenameGroup(group.id)}
                  className="flex-1 min-w-0 bg-[#161616] px-1.5 py-0.5 rounded text-[10px] text-[#e5e5e5] border border-[var(--accent-border)]"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() =>
                  isFocusedSingleView ? undefined : toggleSection(sectionKey)
                }
                onDoubleClick={() => {
                  setRenamingGroupId(group.id);
                  setRenameDraft(group.name);
                }}
                onContextMenu={(e) => openGroupMenu(e, group, groupIndex)}
                className="flex items-center gap-1 min-w-0 flex-1 text-left text-[9.5px] uppercase tracking-wider text-[#b5b5b5] hover:text-[#f0f0f0] select-none cursor-pointer"
                title={`${group.name} (double-click to rename, right-click for options)`}
              >
                {!isFocusedSingleView &&
                  (isCollapsed ? (
                    <ChevronRight className="w-2.5 h-2.5 shrink-0" />
                  ) : (
                    <ChevronDown className="w-2.5 h-2.5 shrink-0" />
                  ))}
                {group.color ? (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: group.color }}
                  />
                ) : (
                  renderGroupIcon(group.icon, group.color)
                )}
                <span className="truncate font-medium">{group.name}</span>
                <span className="text-[9px] text-[#6e6e6e] font-mono shrink-0">
                  ({resolvedMembers.length})
                </span>
              </button>
            )}

            <div className="flex items-center gap-0.5 shrink-0">
              {groupShortcut && (
                <span
                  data-testid={`subtool-group-shortcut-badge-${group.id}`}
                  className="text-[8.5px] font-mono px-1 py-px rounded bg-[#161616] text-[var(--accent)] border border-white/[0.08]"
                  title={`Group shortcut: ${formatShortcutLabel(groupShortcut)}`}
                >
                  {formatShortcutLabel(groupShortcut)}
                </span>
              )}
              <button
                type="button"
                data-testid={`subtool-group-add-brushes-btn-${group.id}`}
                onClick={() =>
                  setAddBrushesGroupId((cur) => (cur === group.id ? null : group.id))
                }
                title={`Add or manage brushes in "${group.name}"`}
                className={`p-0.5 rounded cursor-pointer transition-colors ${
                  isAddingBrushes
                    ? 'text-[var(--accent)] bg-[#2c2c2c]'
                    : 'text-[#7c7c7c] hover:text-[#e5e5e5] hover:bg-[#2c2c2c]'
                }`}
              >
                <Plus className="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                data-testid={`subtool-group-menu-btn-${group.id}`}
                onClick={(e) => openGroupMenu(e, group, groupIndex)}
                title={`Options for "${group.name}"`}
                className="p-0.5 rounded text-[#7c7c7c] hover:text-[#e5e5e5] hover:bg-[#2c2c2c] cursor-pointer"
              >
                <MoreHorizontal className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>

          {/* Inline Add Brushes Picker for this custom group */}
          {isAddingBrushes && (
            <div
              data-testid={`subtool-group-brush-picker-${group.id}`}
              className="mx-0.5 p-1.5 rounded bg-[#161616] border border-white/[0.08] space-y-1"
            >
              <div className="flex items-center justify-between text-[9.5px] text-[#9a9a9a]">
                <span>Assign brushes to &ldquo;{group.name}&rdquo;</span>
                <button
                  type="button"
                  onClick={() => setAddBrushesGroupId(null)}
                  className="text-[#8a8a8a] hover:text-white cursor-pointer"
                  aria-label="Close brush picker"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
              <div className="max-h-32 overflow-y-auto space-y-0.5 pr-0.5">
                {customBrushes.map((cb) => {
                  const inThisGroup = group.brushIds.includes(cb.id);
                  return (
                    <button
                      key={cb.id}
                      type="button"
                      data-testid={`subtool-group-pick-${group.id}-${cb.id}`}
                      onClick={() => {
                        if (inThisGroup) {
                          subToolGroupStoreActions.removeBrushFromAllGroups(cb.id);
                        } else {
                          subToolGroupStoreActions.moveBrushToGroup(cb.id, group.id);
                        }
                      }}
                      className={`w-full flex items-center justify-between gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                        inThisGroup
                          ? 'bg-[#2c2c2c] text-[#f0f0f0]'
                          : 'text-[#8a8a8a] hover:bg-[#242424] hover:text-[#e5e5e5]'
                      }`}
                    >
                      <span className="truncate">{cb.name}</span>
                      {inThisGroup ? (
                        <Check className="w-2.5 h-2.5 text-[var(--accent)] shrink-0" />
                      ) : (
                        <Plus className="w-2.5 h-2.5 opacity-60 shrink-0" />
                      )}
                    </button>
                  );
                })}
                {(isDecorationMode ? DECORATION_BRUSHES : BUILTIN_BRUSHES).map((bb) => {
                  const inThisGroup = group.brushIds.includes(bb.id);
                  return (
                    <button
                      key={bb.id}
                      type="button"
                      data-testid={`subtool-group-pick-${group.id}-${bb.id}`}
                      onClick={() => {
                        if (inThisGroup) {
                          subToolGroupStoreActions.removeBrushFromAllGroups(bb.id);
                        } else {
                          subToolGroupStoreActions.moveBrushToGroup(bb.id, group.id);
                        }
                      }}
                      className={`w-full flex items-center justify-between gap-1 px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                        inThisGroup
                          ? 'bg-[#2c2c2c] text-[#f0f0f0]'
                          : 'text-[#8a8a8a] hover:bg-[#242424] hover:text-[#e5e5e5]'
                      }`}
                    >
                      <span className="truncate">{bb.name}</span>
                      {inThisGroup ? (
                        <Check className="w-2.5 h-2.5 text-[var(--accent)] shrink-0" />
                      ) : (
                        <Plus className="w-2.5 h-2.5 opacity-60 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!isCollapsed &&
            (resolvedMembers.length === 0 ? (
              <div className="mx-0.5 px-2 py-2 rounded border border-dashed border-white/[0.1] bg-[#181818]/70 text-center space-y-1">
                <div className="text-[10px] text-[#7c7c7c]">
                  Drag any brush here or add sub tools
                </div>
                <button
                  type="button"
                  onClick={() => setAddBrushesGroupId(group.id)}
                  className="px-2 py-0.5 rounded bg-[#2a2a2a] hover:bg-[#343434] text-[10px] text-[#e5e5e5] cursor-pointer"
                >
                  + Add Sub Tools
                </button>
              </div>
            ) : (
              resolvedMembers.map((m) =>
                renderBrushRow(m.id, {
                  builtin: m.builtin,
                  custom: m.custom,
                  ownerGroupId: group.id,
                })
              )
            ))}
        </div>
      );
    };

    const getDragGhostHint = (drag: ActiveBrushPointerDrag): string | null => {
      const t = drag.target;
      if (!t) return null;
      if (t.kind === 'create-group') return '+ Create New Group';
      if (t.kind === 'quick-brush-panel') return '+ Pin to Quick Brushes';
      if (t.kind === 'group-tab' || t.kind === 'group-section') {
        if (t.groupId === drag.sourceGroupId) return null;
        return `Move to ${getGroupDisplayLabel(t.groupId, customGroups)}`;
      }
      if (t.kind === 'brush-row') {
        const grpLabel = getGroupDisplayLabel(t.groupId, customGroups);
        return t.groupId === drag.sourceGroupId
          ? `Reorder (${t.position})`
          : `Move to ${grpLabel}`;
      }
      return null;
    };

    const importedMemberIds = builtinGroupMemberIds.custom;
    const isCreateGroupDropActive = activeBrushDrag?.target?.kind === 'create-group';

    return (
      <div ref={rootRef} className="flex flex-col flex-1 min-h-0 overflow-hidden">
        {/* Top Action Bar */}
        <div className="px-1.5 py-1 flex items-center justify-between gap-0.5 shrink-0">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={handleCreateNewBrush}
              title="Create New Brush in Brush Studio"
              className="h-5 px-1 rounded flex items-center gap-0.5 text-[10px] text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#2c2c2c] shrink-0 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>New</span>
            </button>
            <button
              type="button"
              data-testid="subtool-toolbar-new-group-btn"
              onClick={() => {
                setIsCreatingGroup((v) => !v);
                setNewGroupName('');
              }}
              title="Create Custom Sub Tool Group"
              className={`h-5 px-1 rounded flex items-center gap-0.5 text-[10px] shrink-0 cursor-pointer transition-colors ${
                isCreatingGroup
                  ? 'text-[var(--accent)] bg-[#2c2c2c]'
                  : 'text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#2c2c2c]'
              }`}
            >
              <FolderPlus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => void handleDuplicateActiveBrush()}
              title="Duplicate Active Brush"
              className="h-5 px-1 rounded flex items-center text-[10px] text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#2c2c2c] shrink-0 cursor-pointer"
            >
              <Copy className="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              onClick={() => uiStoreActions.setBrushStudioModalOpen(true)}
              title="Edit Active Brush in Brush Studio"
              className="h-5 px-1 rounded flex items-center text-[10px] text-[#8a8a8a] hover:text-[var(--accent)] hover:bg-[#2c2c2c] shrink-0 cursor-pointer"
            >
              <Sliders className="w-2.5 h-2.5" />
            </button>
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              data-testid="subtool-toggle-quick-brush-panel"
              onClick={() => workspaceStoreActions.toggleQuickBrushPanelVisible()}
              title={
                quickBrushVisible
                  ? 'Hide Quick-Access Brush Panel (Shift+B)'
                  : 'Show Quick-Access Brush Panel (Shift+B)'
              }
              aria-pressed={quickBrushVisible}
              className={`h-5 px-1 rounded flex items-center gap-0.5 text-[10px] shrink-0 cursor-pointer transition-colors ${
                quickBrushVisible
                  ? 'text-amber-300 bg-[#2c2c2c]'
                  : 'text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#2c2c2c]'
              }`}
            >
              <Star className="w-2.5 h-2.5" fill={quickBrushVisible ? 'currentColor' : 'none'} />
            </button>
            <button
              type="button"
              onClick={() => sutInputRef.current?.click()}
              title="Import Brush (.inkb, .sut)"
              className="h-5 px-1 rounded flex items-center gap-0.5 text-[10px] text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#2c2c2c] shrink-0 cursor-pointer"
            >
              <FolderDown className="w-2.5 h-2.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                handleExportBrush(
                  activePreset ||
                    (isDecorationMode ? DEFAULT_DECORATION_PRESET_ID : DEFAULT_BRUSH_PRESET_ID)
                )
              }
              title="Export Active Brush (.inkb)"
              className="h-5 px-1 rounded flex items-center gap-0.5 text-[10px] text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#2c2c2c] shrink-0 cursor-pointer"
            >
              <Download className="w-2.5 h-2.5" />
            </button>
          </div>
        </div>

        {/* Wrapping CSP-Style Sub Tool Group Tab Bar (scoped to Decoration when Decoration tool is active) */}
        {isDecorationMode ? (
          <div
            data-testid="subtool-decoration-tab-bar"
            className={`px-1.5 py-1 flex flex-wrap items-center gap-1 shrink-0 bg-[#1a1a1a] border-y transition-colors ${
              isCreateGroupDropActive
                ? 'border-[var(--accent)] bg-[var(--accent-subtle)]'
                : 'border-white/[0.06]'
            }`}
          >
            <button
              type="button"
              data-testid="subtool-deco-tab-all"
              onClick={() => subToolGroupStoreActions.setActiveDecorationTab('all')}
              className={`h-5 px-1.5 rounded text-[10px] shrink-0 transition-colors cursor-pointer ${
                effectiveActiveDecorationTab === 'all'
                  ? 'bg-[#2c2c2c] text-[#f0f0f0] font-medium'
                  : 'text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#242424]'
              }`}
              title="Show all Decoration sub tools"
            >
              All
            </button>

            {/* User Custom Decoration SubTool Group Tabs */}
            {decorationCustomGroups.map((group, idx) => {
              const isTabActive = effectiveActiveDecorationTab === group.id;
              const grpShortcut = shortcuts[getSubToolGroupCommandId(group.id)];
              const isBrushDropOver =
                activeBrushDrag?.target?.kind === 'group-tab' &&
                activeBrushDrag.target.groupId === group.id;
              const isGroupReorderOver = activeGroupDrag?.targetGroupId === group.id;

              return (
                <button
                  key={group.id}
                  type="button"
                  data-testid={`subtool-group-tab-${group.id}`}
                  data-subtool-drop-tab={group.id}
                  data-subtool-custom-tab={group.id}
                  onPointerDown={(e) => startCustomGroupTabDrag(e, group)}
                  onClick={() => {
                    if (suppressNextClickRef.current) return;
                    subToolGroupStoreActions.setActiveDecorationTab(group.id);
                  }}
                  onDoubleClick={() => {
                    subToolGroupStoreActions.setActiveDecorationTab(group.id);
                    setRenamingGroupId(group.id);
                    setRenameDraft(group.name);
                  }}
                  onContextMenu={(e) => openGroupMenu(e, group, idx)}
                  title={`${group.name}${grpShortcut ? ` (${formatShortcutLabel(grpShortcut)})` : ''} — Drag brushes here or right-click for options`}
                  className={`h-5 px-1.5 rounded flex items-center gap-1 text-[10px] shrink-0 max-w-[100px] transition-colors cursor-pointer ${
                    isBrushDropOver || isGroupReorderOver
                      ? 'bg-[var(--accent-subtle)] text-[var(--accent)] ring-1 ring-[var(--accent)]'
                      : isTabActive
                        ? 'bg-[#2c2c2c] text-[#f0f0f0] font-medium'
                        : 'text-[#9a9a9a] hover:text-[#e5e5e5] hover:bg-[#242424]'
                  }`}
                >
                  {group.color ? (
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: group.color }}
                    />
                  ) : (
                    renderGroupIcon(group.icon, group.color)
                  )}
                  <span className="truncate">{group.name}</span>
                </button>
              );
            })}

            {DECORATION_BRUSH_SECTIONS.map((sec) => {
              const isTabActive = effectiveActiveDecorationTab === sec.id;
              const isBrushDropOver =
                activeBrushDrag?.target?.kind === 'group-tab' &&
                activeBrushDrag.target.groupId === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  data-testid={`subtool-group-tab-${sec.id}`}
                  data-subtool-drop-tab={sec.id}
                  onClick={() =>
                    subToolGroupStoreActions.setActiveDecorationTab(sec.id as DecorationCategory)
                  }
                  title={`${sec.label} decoration brushes — Drag any brush here to move it into ${sec.label}`}
                  className={`h-5 px-1.5 rounded text-[10px] shrink-0 transition-colors cursor-pointer ${
                    isBrushDropOver
                      ? 'bg-[var(--accent-subtle)] text-[var(--accent)] ring-1 ring-[var(--accent)]'
                      : isTabActive
                        ? 'bg-[#2c2c2c] text-[#f0f0f0] font-medium'
                        : 'text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#242424]'
                  }`}
                >
                  {sec.label}
                </button>
              );
            })}

            {/* Always-visible "+ Group" Button & CSP Drag-to-Create Drop Target */}
            <button
              type="button"
              data-testid="subtool-create-group-btn"
              data-subtool-drop="create-group"
              onClick={() => {
                setIsCreatingGroup((v) => !v);
                setNewGroupName('');
              }}
              title="Create Custom Sub Tool Group (click or drag any brush here)"
              aria-label="Create Custom Sub Tool Group"
              className={`h-5 px-1.5 rounded flex items-center gap-0.5 text-[10px] shrink-0 transition-colors cursor-pointer border ${
                isCreateGroupDropActive
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-transparent font-semibold'
                  : isCreatingGroup
                    ? 'bg-[#2c2c2c] text-[var(--accent)] border-[var(--accent-border)]'
                    : activeBrushDrag
                      ? 'bg-[#242424] text-[var(--accent)] border-dashed border-[var(--accent-border)]'
                      : 'bg-[#222222] text-[#a0a0a0] hover:text-[var(--accent)] hover:bg-[#2a2a2a] border-white/[0.08]'
              }`}
            >
              <FolderPlus className="w-2.5 h-2.5 shrink-0" />
              <span>{activeBrushDrag ? 'New Group' : '+ Group'}</span>
            </button>
          </div>
        ) : (
        <div
          data-testid="subtool-group-tab-bar"
          className={`px-1.5 py-1 flex flex-wrap items-center gap-1 shrink-0 bg-[#1a1a1a] border-y transition-colors ${
            isCreateGroupDropActive
              ? 'border-[var(--accent)] bg-[var(--accent-subtle)]'
              : 'border-white/[0.06]'
          }`}
        >
          <button
            type="button"
            data-testid="subtool-group-tab-all"
            onClick={() => subToolGroupStoreActions.setActiveTab('all')}
            className={`h-5 px-1.5 rounded text-[10px] shrink-0 transition-colors cursor-pointer ${
              effectiveActiveTab === 'all'
                ? 'bg-[#2c2c2c] text-[#f0f0f0] font-medium'
                : 'text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#242424]'
            }`}
            title="Show all Sub Tool groups"
          >
            All
          </button>

          {/* User Custom SubTool Group Tabs */}
          {brushCustomGroups.map((group, idx) => {
            const isTabActive = effectiveActiveTab === group.id;
            const grpShortcut = shortcuts[getSubToolGroupCommandId(group.id)];
            const isBrushDropOver =
              activeBrushDrag?.target?.kind === 'group-tab' &&
              activeBrushDrag.target.groupId === group.id;
            const isGroupReorderOver = activeGroupDrag?.targetGroupId === group.id;

            return (
              <button
                key={group.id}
                type="button"
                data-testid={`subtool-group-tab-${group.id}`}
                data-subtool-drop-tab={group.id}
                data-subtool-custom-tab={group.id}
                onPointerDown={(e) => startCustomGroupTabDrag(e, group)}
                onClick={() => {
                  if (suppressNextClickRef.current) return;
                  subToolGroupStoreActions.setActiveTab(group.id);
                }}
                onDoubleClick={() => {
                  subToolGroupStoreActions.setActiveTab(group.id);
                  setRenamingGroupId(group.id);
                  setRenameDraft(group.name);
                }}
                onContextMenu={(e) => openGroupMenu(e, group, idx)}
                title={`${group.name}${grpShortcut ? ` (${formatShortcutLabel(grpShortcut)})` : ''} — Drag brushes here or right-click for options`}
                className={`h-5 px-1.5 rounded flex items-center gap-1 text-[10px] shrink-0 max-w-[100px] transition-colors cursor-pointer ${
                  isBrushDropOver || isGroupReorderOver
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent)] ring-1 ring-[var(--accent)]'
                    : isTabActive
                      ? 'bg-[#2c2c2c] text-[#f0f0f0] font-medium'
                      : 'text-[#9a9a9a] hover:text-[#e5e5e5] hover:bg-[#242424]'
                }`}
              >
                {group.color ? (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: group.color }}
                  />
                ) : (
                  renderGroupIcon(group.icon, group.color)
                )}
                <span className="truncate">{group.name}</span>
              </button>
            );
          })}

          {/* Built-in Category Tabs (now full drop targets so you can move ANY brush into ANY group!) */}
          {BUILTIN_BRUSH_SECTIONS.map((sec) => {
            const isTabActive = effectiveActiveTab === sec.id;
            const isBrushDropOver =
              activeBrushDrag?.target?.kind === 'group-tab' &&
              activeBrushDrag.target.groupId === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                data-testid={`subtool-group-tab-${sec.id}`}
                data-subtool-drop-tab={sec.id}
                onClick={() => subToolGroupStoreActions.setActiveTab(sec.id)}
                title={`${sec.label} sub tools — Drag any brush here to move it into ${sec.label}`}
                className={`h-5 px-1.5 rounded text-[10px] shrink-0 transition-colors cursor-pointer ${
                  isBrushDropOver
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent)] ring-1 ring-[var(--accent)]'
                    : isTabActive
                      ? 'bg-[#2c2c2c] text-[#f0f0f0] font-medium'
                      : 'text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#242424]'
                }`}
              >
                {shortBuiltinTabLabel(sec.id, sec.label)}
              </button>
            );
          })}

          {importedMemberIds.length > 0 && (
            <button
              type="button"
              data-testid="subtool-group-tab-custom"
              data-subtool-drop-tab="custom"
              onClick={() => subToolGroupStoreActions.setActiveTab('custom')}
              title="Imported & custom brushes — Drag any brush here to move it into Imported"
              className={`h-5 px-1.5 rounded text-[10px] shrink-0 transition-colors cursor-pointer ${
                activeBrushDrag?.target?.kind === 'group-tab' &&
                activeBrushDrag.target.groupId === 'custom'
                  ? 'bg-[var(--accent-subtle)] text-[var(--accent)] ring-1 ring-[var(--accent)]'
                  : effectiveActiveTab === 'custom'
                    ? 'bg-[#2c2c2c] text-[#f0f0f0] font-medium'
                    : 'text-[#8a8a8a] hover:text-[#e5e5e5] hover:bg-[#242424]'
              }`}
            >
              Imported
            </button>
          )}

          {/* Always-visible "+ Group" Button & CSP Drag-to-Create Drop Target */}
          <button
            type="button"
            data-testid="subtool-create-group-btn"
            data-subtool-drop="create-group"
            onClick={() => {
              setIsCreatingGroup((v) => !v);
              setNewGroupName('');
            }}
            title="Create Custom Sub Tool Group (click or drag any brush here)"
            aria-label="Create Custom Sub Tool Group"
            className={`h-5 px-1.5 rounded flex items-center gap-0.5 text-[10px] shrink-0 transition-colors cursor-pointer border ${
              isCreateGroupDropActive
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-transparent font-semibold'
                : isCreatingGroup
                  ? 'bg-[#2c2c2c] text-[var(--accent)] border-[var(--accent-border)]'
                  : activeBrushDrag
                    ? 'bg-[#242424] text-[var(--accent)] border-dashed border-[var(--accent-border)]'
                    : 'bg-[#222222] text-[#a0a0a0] hover:text-[var(--accent)] hover:bg-[#2a2a2a] border-white/[0.08]'
            }`}
          >
            <FolderPlus className="w-2.5 h-2.5 shrink-0" />
            <span>{activeBrushDrag ? 'New Group' : '+ Group'}</span>
          </button>
        </div>
        )}

        {/* Inline New Custom Group Creator */}
        {isCreatingGroup && (
          <div
            data-testid="subtool-create-group-form"
            className="px-2 py-1.5 bg-[#181818] border-b border-white/[0.08] space-y-1.5 shrink-0"
          >
            <div className="flex items-center gap-1">
              <input
                type="text"
                data-testid="subtool-create-group-input"
                autoFocus
                value={newGroupName}
                maxLength={32}
                placeholder={`Custom Group ${scopedCustomGroups.length + 1}`}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCommitCreateGroup();
                  } else if (e.key === 'Escape') {
                    setIsCreatingGroup(false);
                  }
                }}
                className="flex-1 min-w-0 h-6 px-2 rounded bg-[#121212] text-[11px] text-[#e5e5e5] placeholder-[#6e6e6e] border border-white/[0.1]"
              />
              <button
                type="button"
                data-testid="subtool-create-group-confirm"
                onClick={handleCommitCreateGroup}
                className="h-6 px-2 rounded bg-[var(--accent)] text-[var(--accent-contrast)] text-[10px] font-medium cursor-pointer shrink-0"
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => setIsCreatingGroup(false)}
                aria-label="Cancel creating group"
                className="w-6 h-6 rounded flex items-center justify-center text-[#8a8a8a] hover:text-white hover:bg-[#2c2c2c] cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[9.5px] text-[#7c7c7c]">Tag:</span>
              {SUBTOOL_GROUP_COLOR_SWATCHES.map((sw) => {
                const selected = newGroupColor === sw.hex;
                return (
                  <button
                    key={sw.id}
                    type="button"
                    onClick={() => setNewGroupColor(sw.hex)}
                    title={sw.label}
                    aria-label={`Color ${sw.label}`}
                    className={`w-3.5 h-3.5 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                      selected ? 'ring-1 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                    }`}
                    style={{
                      backgroundColor: sw.hex || '#3a3a3a',
                    }}
                  />
                );
              })}
            </div>
          </div>
        )}

        <input
          type="file"
          ref={sutInputRef}
          accept=".inkb,.sut"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleImportBrush(file);
            e.target.value = '';
          }}
        />

        {/* Compact High-Density Sectioned Sub-Tool List */}
        <div
          ref={scrollListRef}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setIsDraggingFileOver(true);
            }
          }}
          onDragLeave={() => setIsDraggingFileOver(false)}
          onDrop={(e) => {
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              e.preventDefault();
              setIsDraggingFileOver(false);
              const files = Array.from(e.dataTransfer.files).filter((f) =>
                isSupportedBrushFileName(f.name)
              );
              for (const f of files) handleImportBrush(f);
            } else {
              setIsDraggingFileOver(false);
            }
          }}
          className="flex-1 overflow-y-auto px-1.5 py-0.5 space-y-1 relative min-h-[84px]"
        >
          {isDraggingFileOver && (
            <div className="absolute inset-1 bg-[#161616]/95 rounded flex flex-col items-center justify-center p-2 text-center z-30 pointer-events-none">
              <FolderDown className="w-4 h-4 text-[var(--accent)] mb-1" />
              <span className="text-[10px] text-[#e5e5e5]">Drop .inkb / .sut</span>
            </div>
          )}

          {isImportingSut && (
            <div className="px-2 py-1 rounded bg-[#2c2c2c] text-[10px] text-[#e5e5e5] flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span className="truncate">Importing...</span>
            </div>
          )}

          {/* Focused Single Custom Group View (works in both Brush and Decoration modes) */}
          {activeCustomGroup &&
            renderCustomGroupSection(
              activeCustomGroup,
              scopedCustomGroups.findIndex((g) => g.id === activeCustomGroup.id),
              true
            )}

          {/* 'All' View: User Custom Groups at top (scoped to active tool mode) */}
          {((isDecorationMode && effectiveActiveDecorationTab === 'all') ||
            (!isDecorationMode && effectiveActiveTab === 'all')) &&
            scopedCustomGroups.map((group, idx) => renderCustomGroupSection(group, idx, false))}

          {/* Decoration Tool Group Sections (Background, Clothing, Effect — CSP-style) */}
          {isDecorationMode &&
            (effectiveActiveDecorationTab === 'all' ||
              isDecorationCategory(effectiveActiveDecorationTab)) &&
            DECORATION_BRUSH_SECTIONS.filter(
              (sec) =>
                effectiveActiveDecorationTab === 'all' || sec.id === effectiveActiveDecorationTab
            ).map((section) => {
              const memberIds = builtinGroupMemberIds[section.id];
              const resolvedItems = memberIds
                .map((id) => resolveMemberEntry(id))
                .filter((x): x is NonNullable<typeof x> => x !== null);
              if (
                resolvedItems.length === 0 &&
                effectiveActiveDecorationTab === 'all' &&
                !activeBrushDrag
              ) {
                return null;
              }
              const isCollapsed =
                effectiveActiveDecorationTab === 'all' && Boolean(collapsedSections[section.id]);
              const isSectionHighlighted =
                activeBrushDrag?.target?.kind === 'group-section' &&
                activeBrushDrag.target.groupId === section.id;

              return (
                <div
                  key={section.id}
                  data-testid={`subtool-builtin-section-${section.id}`}
                  data-subtool-drop-section={section.id}
                  className={`space-y-0.5 rounded transition-colors ${
                    isSectionHighlighted
                      ? 'bg-[var(--accent-subtle)] ring-1 ring-[var(--accent)] p-0.5'
                      : ''
                  }`}
                >
                  {effectiveActiveDecorationTab === 'all' && (
                    <button
                      type="button"
                      onClick={() => toggleSection(section.id)}
                      className="w-full flex items-center gap-1 px-1 py-0.5 text-[9px] uppercase tracking-wider text-[#6e6e6e] hover:text-[#b5b5b5] select-none cursor-pointer"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-2.5 h-2.5 shrink-0" />
                      ) : (
                        <ChevronDown className="w-2.5 h-2.5 shrink-0" />
                      )}
                      <span>{section.label}</span>
                      <span className="text-[8.5px] text-[#5c5c5c] font-mono">
                        ({resolvedItems.length})
                      </span>
                    </button>
                  )}

                  {!isCollapsed &&
                    (resolvedItems.length === 0 ? (
                      <div className="px-2 py-2 text-[10px] text-[#7c7c7c] text-center border border-dashed border-white/[0.08] rounded">
                        Drag any brush here to add to {section.label}
                      </div>
                    ) : (
                      resolvedItems.map((m) =>
                        renderBrushRow(m.id, {
                          builtin: m.builtin,
                          custom: m.custom,
                          ownerGroupId: section.id,
                        })
                      )
                    ))}
                </div>
              );
            })}

          {/* Built-in Sections (full drop targets for cross-group drag & reorder!) */}
          {!isDecorationMode &&
            (effectiveActiveTab === 'all' || isBuiltinGroupTab(effectiveActiveTab)) &&
            BUILTIN_BRUSH_SECTIONS.filter(
              (sec) => effectiveActiveTab === 'all' || sec.id === effectiveActiveTab
            ).map((section) => {
              const memberIds = builtinGroupMemberIds[section.id];
              const resolvedItems = memberIds
                .map((id) => resolveMemberEntry(id))
                .filter((x): x is NonNullable<typeof x> => x !== null);
              if (resolvedItems.length === 0 && effectiveActiveTab === 'all' && !activeBrushDrag) {
                return null;
              }
              const isCollapsed =
                effectiveActiveTab === 'all' && Boolean(collapsedSections[section.id]);
              const isSectionHighlighted =
                activeBrushDrag?.target?.kind === 'group-section' &&
                activeBrushDrag.target.groupId === section.id;

              return (
                <div
                  key={section.id}
                  data-testid={`subtool-builtin-section-${section.id}`}
                  data-subtool-drop-section={section.id}
                  className={`space-y-0.5 rounded transition-colors ${
                    isSectionHighlighted
                      ? 'bg-[var(--accent-subtle)] ring-1 ring-[var(--accent)] p-0.5'
                      : ''
                  }`}
                >
                  {effectiveActiveTab === 'all' && (
                    <button
                      type="button"
                      onClick={() => toggleSection(section.id)}
                      className="w-full flex items-center gap-1 px-1 py-0.5 text-[9px] uppercase tracking-wider text-[#6e6e6e] hover:text-[#b5b5b5] select-none cursor-pointer"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-2.5 h-2.5 shrink-0" />
                      ) : (
                        <ChevronDown className="w-2.5 h-2.5 shrink-0" />
                      )}
                      <span>{section.label}</span>
                    </button>
                  )}

                  {!isCollapsed &&
                    (resolvedItems.length === 0 ? (
                      <div className="px-2 py-2 text-[10px] text-[#7c7c7c] text-center border border-dashed border-white/[0.08] rounded">
                        Drag any brush here to add to {section.label}
                      </div>
                    ) : (
                      resolvedItems.map((m) =>
                        renderBrushRow(m.id, {
                          builtin: m.builtin,
                          custom: m.custom,
                          ownerGroupId: section.id,
                        })
                      )
                    ))}
                </div>
              );
            })}

          {/* Imported / Custom Brushes Section */}
          {!isDecorationMode &&
            (effectiveActiveTab === 'all' || effectiveActiveTab === 'custom') &&
            (importedMemberIds.length > 0 || (effectiveActiveTab === 'custom' && activeBrushDrag)) && (
              <div
                data-testid="subtool-builtin-section-custom"
                data-subtool-drop-section="custom"
                className={`space-y-0.5 pt-0.5 rounded transition-colors ${
                  activeBrushDrag?.target?.kind === 'group-section' &&
                  activeBrushDrag.target.groupId === 'custom'
                    ? 'bg-[var(--accent-subtle)] ring-1 ring-[var(--accent)] p-0.5'
                    : ''
                }`}
              >
                {effectiveActiveTab === 'all' && (
                  <button
                    type="button"
                    onClick={() => toggleSection('custom')}
                    className="w-full flex items-center gap-1 px-1 py-0.5 text-[9px] uppercase tracking-wider text-[#6e6e6e] hover:text-[#b5b5b5] select-none cursor-pointer"
                  >
                    {collapsedSections.custom ? (
                      <ChevronRight className="w-2.5 h-2.5 shrink-0" />
                    ) : (
                      <ChevronDown className="w-2.5 h-2.5 shrink-0" />
                    )}
                    <span>Imported</span>
                  </button>
                )}

                {(effectiveActiveTab === 'custom' || !collapsedSections.custom) &&
                  importedMemberIds
                    .map((id) => resolveMemberEntry(id))
                    .filter((x): x is NonNullable<typeof x> => x !== null)
                    .map((m) =>
                      renderBrushRow(m.id, {
                        builtin: m.builtin,
                        custom: m.custom,
                        ownerGroupId: 'custom',
                      })
                    )}
              </div>
            )}
        </div>

        {/* Portaled Floating Drag Ghost (Brush Move / Reorder / Create Group) */}
        {activeBrushDrag &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              data-testid="subtool-drag-ghost"
              style={{
                position: 'fixed',
                left: activeBrushDrag.pointerX + 14,
                top: activeBrushDrag.pointerY + 12,
                zIndex: 1200,
              }}
              className="pointer-events-none select-none flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#202020]/95 border border-[var(--accent)] shadow-[0_12px_32px_rgba(0,0,0,0.75)] text-[11px] text-[#f0f0f0]"
            >
              <GripVertical className="w-3 h-3 text-[var(--accent)] shrink-0" />
              <span className="font-medium max-w-[140px] truncate">{activeBrushDrag.name}</span>
              {getDragGhostHint(activeBrushDrag) && (
                <span className="text-[10px] text-[var(--accent)] border-l border-white/[0.12] pl-1.5 whitespace-nowrap">
                  {getDragGhostHint(activeBrushDrag)}
                </span>
              )}
            </div>,
            document.body
          )}

        {/* Portaled Floating Drag Ghost (Custom Group Tab Reorder) */}
        {activeGroupDrag &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              style={{
                position: 'fixed',
                left: activeGroupDrag.pointerX + 12,
                top: activeGroupDrag.pointerY + 10,
                zIndex: 1200,
              }}
              className="pointer-events-none select-none flex items-center gap-1.5 px-2 py-1 rounded bg-[#202020]/95 border border-[var(--accent)] shadow-2xl text-[10px] text-[#f0f0f0]"
            >
              <Folder className="w-3 h-3 text-[var(--accent)]" />
              <span>{activeGroupDrag.name}</span>
            </div>,
            document.body
          )}

        {/* Portaled Brush Right-Click / Options Context Menu */}
        {brushContextMenu &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={contextMenuRef}
              data-testid="subtool-brush-context-menu"
              style={{
                position: 'fixed',
                left: brushContextMenu.x,
                top: brushContextMenu.y,
                zIndex: 1000,
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="w-52 max-h-[80vh] overflow-y-auto rounded-md bg-[#202020] border border-white/[0.12] shadow-2xl p-1 text-[11px] text-[#e5e5e5] select-none"
            >
              <div className="px-2 py-0.5 text-[10px] text-[#8a8a8a] truncate font-medium">
                {brushContextMenu.name}
              </div>
              <div className="my-0.5 h-px bg-white/[0.08]" />

              <button
                type="button"
                data-testid="subtool-ctx-set-shortcut"
                onClick={() => {
                  const target = brushContextMenu;
                  setBrushContextMenu(null);
                  setShortcutModalTarget({
                    commandId: getSubToolCommandId(target.presetId),
                    label: target.name,
                    kind: 'subtool',
                  });
                }}
                className="w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] cursor-pointer text-left"
              >
                <span className="flex items-center gap-1.5">
                  <Keyboard className="w-3 h-3 text-[var(--accent)]" />
                  <span>Set Shortcut...</span>
                </span>
                {shortcuts[getSubToolCommandId(brushContextMenu.presetId)] && (
                  <span className="text-[9px] font-mono text-[#9a9a9a]">
                    {formatShortcutLabel(shortcuts[getSubToolCommandId(brushContextMenu.presetId)])}
                  </span>
                )}
              </button>

              {shortcuts[getSubToolCommandId(brushContextMenu.presetId)] && (
                <button
                  type="button"
                  onClick={() => {
                    updateShortcutOverride(getSubToolCommandId(brushContextMenu.presetId), null);
                    setBrushContextMenu(null);
                  }}
                  className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] text-[#9a9a9a] hover:text-[#e5e5e5] cursor-pointer text-left"
                >
                  <X className="w-3 h-3" />
                  <span>Clear Shortcut</span>
                </button>
              )}

              <div className="my-0.5 h-px bg-white/[0.08]" />
              <div className="px-2 py-0.5 text-[9.5px] uppercase tracking-wider text-[#7c7c7c]">
                Move to Sub Tool Group
              </div>

              {(() => {
                const currentGroupId = getEffectiveBrushGroupId(
                  brushContextMenu.presetId,
                  customGroups,
                  brushGroupOverrides,
                  customBrushes
                );
                const factoryGroupId = getFactoryGroupIdForBrush(
                  brushContextMenu.presetId,
                  customBrushes
                );

                return (
                  <>
                    {scopedCustomGroups.map((g) => {
                      const isMember = currentGroupId === g.id;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          data-testid={`subtool-ctx-move-group-${g.id}`}
                          onClick={() => {
                            subToolGroupStoreActions.moveBrushToGroup(
                              brushContextMenu.presetId,
                              g.id
                            );
                            uiStoreActions.showToast(
                              `Moved "${brushContextMenu.name}" to "${g.name}"`
                            );
                            setBrushContextMenu(null);
                          }}
                          className="w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] cursor-pointer text-left"
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: g.color || '#8a8a8a' }}
                            />
                            <span className="truncate">{g.name}</span>
                          </span>
                          {isMember && <Check className="w-3 h-3 text-[var(--accent)] shrink-0" />}
                        </button>
                      );
                    })}

                    {(isDecorationMode ? DECORATION_BRUSH_SECTIONS : BUILTIN_BRUSH_SECTIONS).map(
                      (sec) => {
                      const isMember = currentGroupId === sec.id;
                      return (
                        <button
                          key={sec.id}
                          type="button"
                          data-testid={`subtool-ctx-move-group-${sec.id}`}
                          onClick={() => {
                            subToolGroupStoreActions.moveBrushToGroup(
                              brushContextMenu.presetId,
                              sec.id,
                              undefined,
                              builtinGroupMemberIds[sec.id]
                            );
                            uiStoreActions.showToast(
                              `Moved "${brushContextMenu.name}" to "${sec.label}"`
                            );
                            setBrushContextMenu(null);
                          }}
                          className="w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] text-[#cccccc] hover:text-white cursor-pointer text-left"
                        >
                          <span className="truncate">{sec.label}</span>
                          {isMember && <Check className="w-3 h-3 text-[var(--accent)] shrink-0" />}
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      data-testid="subtool-ctx-new-group-with-brush"
                      onClick={() => {
                        const target = brushContextMenu;
                        setBrushContextMenu(null);
                        handleCreateGroupFromBrush(target.presetId, target.name);
                      }}
                      className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] text-[var(--accent)] cursor-pointer text-left"
                    >
                      <FolderPlus className="w-3 h-3 shrink-0" />
                      <span>New Group with Brush...</span>
                    </button>

                    {currentGroupId !== factoryGroupId && (
                      <button
                        type="button"
                        data-testid="subtool-ctx-return-default"
                        onClick={() => {
                          subToolGroupStoreActions.removeBrushFromAllGroups(
                            brushContextMenu.presetId
                          );
                          uiStoreActions.showToast(
                            `Returned "${brushContextMenu.name}" to default section`
                          );
                          setBrushContextMenu(null);
                        }}
                        className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] text-[#b5b5b5] hover:text-white cursor-pointer text-left"
                      >
                        <Undo2 className="w-3 h-3 shrink-0" />
                        <span>Return to Default Section</span>
                      </button>
                    )}
                  </>
                );
              })()}

              <div className="my-0.5 h-px bg-white/[0.08]" />

              <button
                type="button"
                onClick={() => {
                  handleTogglePinToQuickPanel(brushContextMenu.presetId, brushContextMenu.name);
                  setBrushContextMenu(null);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] cursor-pointer text-left"
              >
                <Star className="w-3 h-3 text-amber-300" />
                <span>
                  {quickBrushSet.has(migrateLegacyPresetId(brushContextMenu.presetId))
                    ? 'Unpin from Quick Brushes'
                    : 'Pin to Quick Brushes'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const target = brushContextMenu;
                  setBrushContextMenu(null);
                  activateSubToolPreset(target.presetId, customBrushes);
                  uiStoreActions.setBrushStudioModalOpen(true);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] cursor-pointer text-left"
              >
                <Sliders className="w-3 h-3 text-[#8a8a8a]" />
                <span>Edit in Brush Studio</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const target = brushContextMenu;
                  setBrushContextMenu(null);
                  void handleDuplicateActiveBrush(target.presetId);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] cursor-pointer text-left"
              >
                <Copy className="w-3 h-3 text-[#8a8a8a]" />
                <span>Duplicate</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const target = brushContextMenu;
                  setBrushContextMenu(null);
                  void handleExportBrush(target.presetId);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] cursor-pointer text-left"
              >
                <Download className="w-3 h-3 text-[#8a8a8a]" />
                <span>Export (.inkb)</span>
              </button>

              {brushContextMenu.customBrush && (
                <>
                  <div className="my-0.5 h-px bg-white/[0.08]" />
                  <button
                    type="button"
                    onClick={() => {
                      const cb = brushContextMenu.customBrush!;
                      setBrushContextMenu(null);
                      void handleDeleteCustomBrush(undefined, cb);
                    }}
                    className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] text-rose-400 cursor-pointer text-left"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Delete Brush</span>
                  </button>
                </>
              )}
            </div>,
            document.body
          )}

        {/* Portaled Custom Group Right-Click / Options Menu */}
        {groupContextMenu &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={contextMenuRef}
              data-testid="subtool-group-context-menu"
              style={{
                position: 'fixed',
                left: groupContextMenu.x,
                top: groupContextMenu.y,
                zIndex: 1000,
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="w-48 rounded-md bg-[#202020] border border-white/[0.12] shadow-2xl p-1 text-[11px] text-[#e5e5e5] select-none"
            >
              <div className="px-2 py-0.5 text-[10px] text-[#8a8a8a] truncate font-medium">
                Group: {groupContextMenu.group.name}
              </div>
              <div className="my-0.5 h-px bg-white/[0.08]" />

              <button
                type="button"
                data-testid="subtool-grp-ctx-rename"
                onClick={() => {
                  const grp = groupContextMenu.group;
                  setGroupContextMenu(null);
                  setRenamingGroupId(grp.id);
                  setRenameDraft(grp.name);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] cursor-pointer text-left"
              >
                <PencilLine className="w-3 h-3 text-[#8a8a8a]" />
                <span>Rename Group</span>
              </button>

              <button
                type="button"
                data-testid="subtool-grp-ctx-add-brushes"
                onClick={() => {
                  const grp = groupContextMenu.group;
                  setGroupContextMenu(null);
                  if (isDecorationCustomGroup(grp)) {
                    subToolGroupStoreActions.setActiveDecorationTab(grp.id);
                  } else {
                    subToolGroupStoreActions.setActiveTab(grp.id);
                  }
                  setAddBrushesGroupId(grp.id);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] cursor-pointer text-left"
              >
                <Plus className="w-3 h-3 text-[var(--accent)]" />
                <span>Manage Brushes...</span>
              </button>

              <button
                type="button"
                data-testid="subtool-grp-ctx-shortcut"
                onClick={() => {
                  const grp = groupContextMenu.group;
                  setGroupContextMenu(null);
                  setShortcutModalTarget({
                    commandId: getSubToolGroupCommandId(grp.id),
                    label: `Group: ${grp.name}`,
                    kind: 'group',
                  });
                }}
                className="w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] cursor-pointer text-left"
              >
                <span className="flex items-center gap-1.5">
                  <Keyboard className="w-3 h-3 text-[var(--accent)]" />
                  <span>Set Shortcut...</span>
                </span>
                {shortcuts[getSubToolGroupCommandId(groupContextMenu.group.id)] && (
                  <span className="text-[9px] font-mono text-[#9a9a9a]">
                    {formatShortcutLabel(
                      shortcuts[getSubToolGroupCommandId(groupContextMenu.group.id)]
                    )}
                  </span>
                )}
              </button>

              <div className="px-2 py-1 space-y-1">
                <div className="text-[9.5px] text-[#7c7c7c]">Group Tag Color</div>
                <div className="flex items-center gap-1.5">
                  {SUBTOOL_GROUP_COLOR_SWATCHES.map((sw) => (
                    <button
                      key={sw.id}
                      type="button"
                      onClick={() => {
                        subToolGroupStoreActions.updateGroupAppearance(
                          groupContextMenu.group.id,
                          { color: sw.hex }
                        );
                        setGroupContextMenu(null);
                      }}
                      title={sw.label}
                      className={`w-3.5 h-3.5 rounded-full cursor-pointer ${
                        groupContextMenu.group.color === sw.hex
                          ? 'ring-1 ring-white scale-110'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: sw.hex || '#3a3a3a' }}
                    />
                  ))}
                </div>
              </div>

              <div className="my-0.5 h-px bg-white/[0.08]" />

              <button
                type="button"
                disabled={groupContextMenu.index <= 0}
                onClick={() => {
                  subToolGroupStoreActions.moveGroup(groupContextMenu.group.id, -1);
                  setGroupContextMenu(null);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer text-left"
              >
                <ArrowLeft className="w-3 h-3 text-[#8a8a8a]" />
                <span>Move Group Left</span>
              </button>

              <button
                type="button"
                disabled={groupContextMenu.index >= scopedCustomGroups.length - 1}
                onClick={() => {
                  subToolGroupStoreActions.moveGroup(groupContextMenu.group.id, 1);
                  setGroupContextMenu(null);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer text-left"
              >
                <ArrowRight className="w-3 h-3 text-[#8a8a8a]" />
                <span>Move Group Right</span>
              </button>

              <div className="my-0.5 h-px bg-white/[0.08]" />

              <button
                type="button"
                data-testid="subtool-grp-ctx-delete"
                onClick={() => {
                  const grp = groupContextMenu.group;
                  setGroupContextMenu(null);
                  void handleDeleteCustomGroup(grp);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded hover:bg-[#2c2c2c] text-rose-400 cursor-pointer text-left"
              >
                <Trash2 className="w-3 h-3" />
                <span>Delete Group</span>
              </button>
            </div>,
            document.body
          )}

        {/* Inline SubTool / Custom Group Shortcut Recorder Modal */}
        {shortcutModalTarget && (
          <SubToolShortcutModal
            commandId={shortcutModalTarget.commandId}
            targetLabel={shortcutModalTarget.label}
            targetKind={shortcutModalTarget.kind}
            currentShortcut={shortcuts[shortcutModalTarget.commandId] || ''}
            shortcuts={shortcuts}
            allCommands={allShortcutCommands}
            onAssign={(cmdId, shortcut, conflictIds) =>
              updateShortcutOverride(cmdId, shortcut, conflictIds)
            }
            onClear={(cmdId) => updateShortcutOverride(cmdId, null)}
            onClose={() => setShortcutModalTarget(null)}
          />
        )}
      </div>
    );
  }
);

SubToolList.displayName = 'SubToolList';
