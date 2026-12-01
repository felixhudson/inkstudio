import { useMemo } from 'react';
import {
  AnimationTimeline,
  CanvasDimensions,
  CanvasSelection,
  CmykStandard,
  ExpressionColor,
  FilterType,
  LayerItem,
  MenuSection,
  SoftProofSettings,
  TransformMode,
  isFolderLikeLayer,
} from '../types/editor';
import { PerspectiveRuler, StraightRuler } from '../types/perspective';
import { createDefaultAnimationTimeline } from '../utils/animationEngine';
import { createDefaultPerspectiveRuler, applyWormsEyePreset } from '../utils/perspectiveMath';
import {
  buildExportableBrush,
  exportBrushToInkbFile,
  importBrushFile,
} from '../utils/inkbBrushFormat';
import { getCachedCustomBrushes } from '../utils/brushStorage';
import { DEFAULT_BRUSH_PRESET_ID } from '../utils/brushPresetManager';
import { Bug } from 'lucide-react';
import { COMMUNITY_LINKS } from '../components/SocialIcons';
import { GITHUB_ISSUES_URL, openExternalUrl } from '../utils/externalLinks';
import { TonalCorrectionType } from '../utils/tonalEngine';
import { AnyFilterParams } from './useTonalAndFilterActions';
import {
  documentStoreActions,
  toolStoreActions,
  uiStoreActions,
  useDocumentStore,
  useToolStore,
  useUiStore,
  useWorkspaceStore,
  workspaceStoreActions,
} from '../stores';
import {
  ALL_DOCK_PANEL_IDS,
  BUILT_IN_WORKSPACE_PRESET_IDS,
  DOCK_PANEL_META,
  WORKSPACE_PRESET_LABELS,
} from '../types/workspace';
import { listVisiblePanelIds } from '../utils/workspacePresets';
import { isTauriEnvironment } from './useMultiplayer';
import { updaterService } from '../services/updaterService';
import { useUpdaterStore } from '../stores/useUpdaterStore';

export interface UseAppMenuSectionsParams {
  hasOpenDocument: boolean;
  dimensions: CanvasDimensions;
  layers: LayerItem[];
  activeLayer: LayerItem | undefined;
  activeLayerId: string;
  selection: CanvasSelection | null;
  canUndo: boolean;
  canRedo: boolean;
  flipX: boolean;
  flipY: boolean;
  isWebtoonMode: boolean;
  perspectiveRuler: PerspectiveRuler | null;
  straightRuler?: StraightRuler | null;
  softProofSettings: SoftProofSettings;
  activeAnimationTimeline: AnimationTimeline | null;
  clearCanvas: () => void;
  handleUndo: () => void;
  redo: () => void;
  handleTriggerOpenFile: () => void;
  handleTriggerImport3DFile: () => void;
  handleSave: () => void;
  handleSaveAs: () => void;
  handleExportImage: () => void;
  handleCutSelection: () => void;
  handleCopySelection: () => void;
  handleMoveSelectionToNewLayer: () => void;
  handleClearSelection: () => void;
  handleDeleteOutsideSelection: () => void;
  handleCopySelectedLayer: () => void;
  handlePasteSelectedLayer: () => void;
  handleTriggerPasteFromFile: () => void;
  handleDeleteSelectedLayer: () => void;
  handleClearActiveLayer: () => void;
  handleStartTransform: (initialMode?: TransformMode) => void;
  handleDeselect: () => void;
  handleFillSelectionColor: () => void;
  handleOpenTonalModal: (type: TonalCorrectionType) => void;
  handleApplyReverseGradient: () => void;
  handleSelectAll: () => void;
  handleInvertSelection: () => void;
  handleExpandSelection: (pixels?: number) => void;
  handleContractSelection: (pixels?: number) => void;
  handleFeatherSelection: (radius?: number) => void;
  handleAddLayer: (type?: 'raster' | 'folder') => void;
  handleFillScreentone?: () => void;
  toggleTone?: (layerId: string) => void;
  handleOpenAdjustmentModal: (
    layerId?: string,
    initialType?: 'curves' | 'gradient-map' | 'levels' | 'color-balance'
  ) => void;
  addLayerMask: (layerId: string) => void;
  removeLayerMask: (layerId: string) => void;
  toggleLayerMask: (layerId: string) => void;
  toggleMaskLinked: (layerId: string) => void;
  duplicateLayer: (layerId: string) => void;
  handleMergeDown: () => void;
  handleMergeFolder?: (folderId?: string) => void;
  handleOpenLayerStylesModal: (layerId?: string) => void;
  toggleLayerColor: (layerId: string) => void;
  handleConvertLayer: (layerId: string, mode: ExpressionColor) => void;
  deleteLayer: (layerId: string) => void;
  handleApplyFilter: (type: FilterType, params?: AnyFilterParams) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoomAndCenter: () => void;
  resetZoomTo100: () => void;
  resetRotation: () => void;
  toggleFlipHorizontal: () => void;
  toggleFlipVertical: () => void;
  resetViewFlip: () => void;
  handleUpdateAnimationTimeline: (timeline: AnimationTimeline | null) => void;
  handleAddAnimationCel: (frameIndex: number) => void;
  handleAddDefaultFrameFolder?: () => void;
  handleRasterizeLayer?: (layerId: string) => void;
  isTimelapseRecording?: boolean;
  handleToggleTimelapseRecording?: () => void;
  showToast: (msg: string) => void;
}

export function useAppMenuSections(params: UseAppMenuSectionsParams): MenuSection[] {
  const {
    hasOpenDocument,
    dimensions,
    layers,
    activeLayer,
    activeLayerId,
    selection,
    canUndo,
    canRedo,
    flipX,
    flipY,
    isWebtoonMode,
    perspectiveRuler,
    straightRuler,
    softProofSettings,
    activeAnimationTimeline,
    clearCanvas,
    handleUndo,
    redo,
    handleTriggerOpenFile,
    handleTriggerImport3DFile,
    handleSave,
    handleSaveAs,
    handleExportImage,
    handleCutSelection,
    handleCopySelection,
    handleMoveSelectionToNewLayer,
    handleClearSelection,
    handleDeleteOutsideSelection,
    handleCopySelectedLayer,
    handlePasteSelectedLayer,
    handleTriggerPasteFromFile,
    handleDeleteSelectedLayer,
    handleClearActiveLayer,
    handleStartTransform,
    handleDeselect,
    handleFillSelectionColor,
    handleOpenTonalModal,
    handleApplyReverseGradient,
    handleSelectAll,
    handleInvertSelection,
    handleExpandSelection,
    handleContractSelection,
    handleFeatherSelection,
    handleAddLayer,
    handleFillScreentone,
    toggleTone,
    handleOpenAdjustmentModal,
    addLayerMask,
    removeLayerMask,
    toggleLayerMask,
    toggleMaskLinked,
    duplicateLayer,
    handleMergeDown,
    handleMergeFolder,
    handleOpenLayerStylesModal,
    toggleLayerColor,
    handleConvertLayer,
    deleteLayer,
    handleApplyFilter: _handleApplyFilter,
    zoomIn,
    zoomOut,
    resetZoomAndCenter,
    resetZoomTo100,
    resetRotation,
    toggleFlipHorizontal,
    toggleFlipVertical,
    resetViewFlip,
    handleUpdateAnimationTimeline,
    handleAddAnimationCel,
    handleAddDefaultFrameFolder,
    handleRasterizeLayer,
    isTimelapseRecording = false,
    handleToggleTimelapseRecording,
    showToast,
  } = params;

  const activePreset = useWorkspaceStore((s) => s.activePreset);
  const activeSavedWorkspaceId = useWorkspaceStore((s) => s.activeSavedWorkspaceId);
  const savedWorkspaces = useWorkspaceStore((s) => s.savedWorkspaces);
  const leftHandedMode = useWorkspaceStore((s) => s.leftHandedMode);
  const workspaceLocks = useWorkspaceStore((s) => s.workspaceLocks);
  const workspaceLayout = useWorkspaceStore((s) => s.layout);
  const palettesHidden = useWorkspaceStore((s) => s.palettesHidden);
  const quickBrushPanelVisible = useWorkspaceStore((s) => s.quickBrushPanel.visible);
  const showStatusBar = useWorkspaceStore((s) => s.showStatusBar);
  const showDocumentTabs = useWorkspaceStore((s) => s.showDocumentTabs);
  const showCommandBar = useWorkspaceStore((s) => s.showCommandBar);
  const showToolOptionsBar = useWorkspaceStore((s) => s.showToolOptionsBar);
  const navigatorPreviewMode = useWorkspaceStore((s) => s.navigatorPreviewMode);
  const isAppearanceStudioOpen = useUiStore((s) => s.isAppearanceStudioOpen);
  const valueCheckEnabled = useDocumentStore((s) => s.valueCheckEnabled);
  const visiblePanels = useMemo(() => listVisiblePanelIds(workspaceLayout), [workspaceLayout]);

  return useMemo(
    () => [
      {
        id: 'file',
        label: 'File',
        items: [
          {
            id: 'file-new',
            label: 'New...',
            shortcut: 'Ctrl+N',
            onClick: () => uiStoreActions.setNewCanvasModalOpen(true),
          },
          {
            id: 'file-open',
            label: 'Open...',
            shortcut: 'Ctrl+O',
            onClick: handleTriggerOpenFile,
          },
          {
            id: 'file-import-brush',
            label: 'Import Brush (.inkb, .sut)...',
            onClick: () => {
              const input = document.createElement('input');
              input.type = 'file';
              input.accept = '.inkb,.sut';
              input.onchange = async () => {
                const file = input.files?.[0];
                if (file) {
                  try {
                    uiStoreActions.setLoading(true, `Importing Brush: ${file.name}...`);
                    const parsedBrush = await importBrushFile(file);
                    showToast(`Imported brush "${parsedBrush.name}"`);
                  } catch (err: unknown) {
                    const msg =
                      err instanceof Error ? err.message : 'Failed to import brush file.';
                    showToast(msg);
                  } finally {
                    uiStoreActions.setLoading(false, '');
                  }
                }
              };
              input.click();
            },
          },
          {
            id: 'file-export-brush',
            label: 'Export Active Brush (.inkb)...',
            onClick: async () => {
              try {
                const toolState = useToolStore.getState();
                const presetId = toolState.activePresetId || DEFAULT_BRUSH_PRESET_ID;
                const exportable = buildExportableBrush(
                  presetId,
                  getCachedCustomBrushes(),
                  toolState.brushSettings
                );
                const result = await exportBrushToInkbFile(exportable);
                if (result.exported) {
                  showToast(`Exported brush "${result.fileName}"`);
                }
              } catch (err: unknown) {
                const msg =
                  err instanceof Error ? err.message : 'Failed to export brush.';
                showToast(msg);
              }
            },
          },
          {
            id: 'file-import-3d',
            label: 'Import 3D Model (.glb, .obj)...',
            disabled: !hasOpenDocument,
            onClick: handleTriggerImport3DFile,
          },
          { id: 'file-div-1', label: '', divider: true },
          {
            id: 'file-save',
            label: 'Save',
            shortcut: 'Ctrl+S',
            disabled: !hasOpenDocument,
            onClick: handleSave,
          },
          {
            id: 'file-save-as',
            label: 'Save As...',
            shortcut: 'Ctrl+Shift+S',
            disabled: !hasOpenDocument,
            onClick: handleSaveAs,
          },
          {
            id: 'file-export-image',
            label: 'Export Image...',
            disabled: !hasOpenDocument,
            onClick: handleExportImage,
          },
          {
            id: 'file-export-webtoon',
            label: 'Export Webtoon Chapter Slices (.zip)...',
            disabled: !hasOpenDocument,
            onClick: () => uiStoreActions.setWebtoonExportModalOpen(true),
          },
          {
            id: 'file-timelapse-submenu',
            label: 'Time-lapse',
            disabled: !hasOpenDocument,
            submenu: [
              {
                id: 'file-timelapse-record',
                label: isTimelapseRecording ? 'Pause Time-lapse Recording' : 'Record Time-lapse',
                checked: isTimelapseRecording,
                onClick: () => handleToggleTimelapseRecording?.(),
              },
              {
                id: 'file-timelapse-export',
                label: 'Preview & Export Time-lapse...',
                onClick: () => uiStoreActions.setTimelapseExportModalOpen(true),
              },
            ],
          },
          { id: 'file-div-2', label: '', divider: true },
          {
            id: 'file-clear',
            label: 'Clear Canvas',
            danger: true,
            disabled: !hasOpenDocument,
            onClick: clearCanvas,
          },
        ],
      },
      {
        id: 'edit',
        label: 'Edit',
        items: [
          {
            id: 'edit-undo',
            label: 'Undo',
            shortcut: 'Ctrl+Z',
            disabled: !hasOpenDocument || !canUndo,
            onClick: handleUndo,
          },
          {
            id: 'edit-redo',
            label: 'Redo',
            shortcut: 'Ctrl+Y',
            disabled: !hasOpenDocument || !canRedo,
            onClick: redo,
          },
          { id: 'edit-div-1', label: '', divider: true },
          {
            id: 'edit-cut',
            label: 'Cut',
            shortcut: 'Ctrl+X',
            disabled: !hasOpenDocument || !activeLayer || !selection,
            onClick: handleCutSelection,
          },
          {
            id: 'edit-copy',
            label: 'Copy',
            shortcut: 'Ctrl+C',
            disabled: !hasOpenDocument || !activeLayer,
            onClick: selection ? handleCopySelection : handleCopySelectedLayer,
          },
          {
            id: 'edit-paste',
            label: 'Paste',
            shortcut: 'Ctrl+V',
            disabled: !hasOpenDocument,
            onClick: handlePasteSelectedLayer,
          },
          {
            id: 'edit-move-selection-layer',
            label: 'Move Selection to New Layer',
            shortcut: 'Ctrl+Shift+J',
            disabled: !hasOpenDocument || !activeLayer || !selection,
            onClick: handleMoveSelectionToNewLayer,
          },
          {
            id: 'edit-paste-file',
            label: 'Paste from file...',
            disabled: !hasOpenDocument,
            onClick: handleTriggerPasteFromFile,
          },
          {
            id: 'edit-import-3d',
            label: 'Import 3D File (.glb, .obj)...',
            disabled: !hasOpenDocument,
            onClick: handleTriggerImport3DFile,
          },
          {
            id: 'edit-delete',
            label: 'Delete',
            shortcut: 'Del',
            danger: true,
            disabled: !hasOpenDocument || layers.filter((l) => l.type === 'raster').length <= 1,
            onClick: handleDeleteSelectedLayer,
          },
          {
            id: 'edit-clear-layer',
            label: 'Clear Active Layer',
            disabled: !hasOpenDocument || !activeLayer,
            onClick: handleClearActiveLayer,
          },
          {
            id: 'edit-transform',
            label: 'Free Transform',
            shortcut: 'Ctrl+T',
            disabled: !hasOpenDocument,
            onClick: () => handleStartTransform('affine'),
          },
          {
            id: 'edit-puppet-warp',
            label: 'Puppet Warp',
            shortcut: 'Ctrl+Shift+T',
            disabled: !hasOpenDocument,
            onClick: () => handleStartTransform('puppet'),
          },
          {
            id: 'edit-cage-transform',
            label: 'Cage Transform',
            disabled: !hasOpenDocument,
            onClick: () => handleStartTransform('cage'),
          },
          {
            id: 'edit-deselect',
            label: 'Deselect',
            shortcut: 'Ctrl+D',
            disabled: !hasOpenDocument || !selection,
            onClick: handleDeselect,
          },
          {
            id: 'edit-fill-sel',
            label: 'Fill Selection',
            disabled: !hasOpenDocument || !selection,
            onClick: handleFillSelectionColor,
          },
          {
            id: 'edit-tonal-correction',
            label: 'Tonal Correction',
            disabled:
              !hasOpenDocument || !activeLayer || activeLayer.locked || activeLayer.type !== 'raster',
            submenu: [
              {
                id: 'edit-tonal-brightness-contrast',
                label: 'Brightness/Contrast...',
                disabled:
                  !hasOpenDocument ||
                  !activeLayer ||
                  activeLayer.locked ||
                  activeLayer.type !== 'raster',
                onClick: () => handleOpenTonalModal('brightness-contrast'),
              },
              {
                id: 'edit-tonal-hue-saturation',
                label: 'Hue/Saturation/Luminosity...',
                shortcut: 'Ctrl+U',
                disabled:
                  !hasOpenDocument ||
                  !activeLayer ||
                  activeLayer.locked ||
                  activeLayer.type !== 'raster',
                onClick: () => handleOpenTonalModal('hue-saturation'),
              },
              {
                id: 'edit-tonal-posterization',
                label: 'Posterization...',
                disabled:
                  !hasOpenDocument ||
                  !activeLayer ||
                  activeLayer.locked ||
                  activeLayer.type !== 'raster',
                onClick: () => handleOpenTonalModal('posterization'),
              },
              {
                id: 'edit-tonal-reverse-gradient',
                label: 'Reverse Gradient',
                shortcut: 'Ctrl+I',
                disabled:
                  !hasOpenDocument ||
                  !activeLayer ||
                  activeLayer.locked ||
                  activeLayer.type !== 'raster',
                onClick: handleApplyReverseGradient,
              },
              {
                id: 'edit-tonal-level-correction',
                label: 'Level Correction...',
                disabled:
                  !hasOpenDocument ||
                  !activeLayer ||
                  activeLayer.locked ||
                  activeLayer.type !== 'raster',
                onClick: () => handleOpenTonalModal('level-correction'),
              },
              {
                id: 'edit-tonal-binarization',
                label: 'Binarization...',
                disabled:
                  !hasOpenDocument ||
                  !activeLayer ||
                  activeLayer.locked ||
                  activeLayer.type !== 'raster',
                onClick: () => handleOpenTonalModal('binarization'),
              },
            ],
          },
          { id: 'edit-div-2', label: '', divider: true },
          {
            id: 'edit-resize-canvas',
            label: 'Resize Canvas...',
            disabled: !hasOpenDocument,
            onClick: () => uiStoreActions.setResizeCanvasModalOpen(true),
          },
          { id: 'edit-div-3', label: '', divider: true },
          {
            id: 'edit-settings',
            label: 'Settings...',
            shortcut: 'Ctrl+,',
            onClick: () => uiStoreActions.setSettingsModalOpen(true),
          },
        ],
      },
      {
        id: 'select',
        label: 'Select',
        items: [
          {
            id: 'select-all',
            label: 'Select All',
            shortcut: 'Ctrl+A',
            disabled: !hasOpenDocument,
            onClick: handleSelectAll,
          },
          {
            id: 'select-deselect',
            label: 'Deselect',
            shortcut: 'Ctrl+D',
            disabled: !hasOpenDocument || !selection,
            onClick: handleDeselect,
          },
          {
            id: 'select-invert',
            label: 'Invert Selection',
            shortcut: 'Ctrl+Shift+I',
            disabled: !hasOpenDocument,
            onClick: handleInvertSelection,
          },
          { id: 'select-div-1', label: '', divider: true },
          {
            id: 'select-expand',
            label: 'Expand (+5px)...',
            disabled: !hasOpenDocument || !selection,
            onClick: () => handleExpandSelection(5),
          },
          {
            id: 'select-contract',
            label: 'Contract (-5px)...',
            disabled: !hasOpenDocument || !selection,
            onClick: () => handleContractSelection(5),
          },
          {
            id: 'select-feather',
            label: 'Feather (5px)...',
            disabled: !hasOpenDocument || !selection,
            onClick: () => handleFeatherSelection(5),
          },
          { id: 'select-div-2', label: '', divider: true },
          {
            id: 'select-cut',
            label: 'Cut Selection',
            shortcut: 'Ctrl+X',
            disabled: !hasOpenDocument || !selection,
            onClick: handleCutSelection,
          },
          {
            id: 'select-copy',
            label: 'Copy Selection',
            shortcut: 'Ctrl+C',
            disabled: !hasOpenDocument || !selection,
            onClick: handleCopySelection,
          },
          {
            id: 'select-move-to-layer',
            label: 'Move Selection to New Layer',
            shortcut: 'Ctrl+Shift+J',
            disabled: !hasOpenDocument || !selection,
            onClick: handleMoveSelectionToNewLayer,
          },
          { id: 'select-div-3', label: '', divider: true },
          {
            id: 'select-delete',
            label: 'Delete Selection',
            shortcut: 'Del',
            danger: true,
            disabled: !hasOpenDocument || !selection,
            onClick: handleClearSelection,
          },
          {
            id: 'select-delete-outside',
            label: 'Delete Outside Selection',
            danger: true,
            disabled: !hasOpenDocument || !selection,
            onClick: handleDeleteOutsideSelection,
          },
          { id: 'select-div-4', label: '', divider: true },
          {
            id: 'select-transform',
            label: 'Transform Selection',
            shortcut: 'Ctrl+T',
            disabled: !hasOpenDocument || !selection,
            onClick: handleStartTransform,
          },
        ],
      },
      {
        id: 'layer',
        label: 'Layer',
        items: [
          {
            id: 'layer-new-raster',
            label: 'New Raster Layer',
            shortcut: 'Ctrl+Shift+N',
            disabled: !hasOpenDocument,
            onClick: () => handleAddLayer('raster'),
          },
          {
            id: 'layer-new-folder',
            label: 'New Folder',
            disabled: !hasOpenDocument,
            onClick: () => handleAddLayer('folder'),
          },
          {
            id: 'layer-new-screentone',
            label: 'New Screentone Layer...',
            disabled: !hasOpenDocument || !handleFillScreentone,
            onClick: () => handleFillScreentone?.(),
          },
          {
            id: 'layer-new-3d',
            label: 'New 3D Reference Layer...',
            disabled: !hasOpenDocument,
            onClick: () => {
              toolStoreActions.selectTool('3d');
              uiStoreActions.set3DLayerOpen(true);
            },
          },
          {
            id: 'layer-new-adjustment',
            label: 'New Adjustment Layer',
            disabled: !hasOpenDocument,
            submenu: [
              {
                id: 'layer-adj-curves',
                label: 'Tone Curves...',
                onClick: () => handleOpenAdjustmentModal(undefined, 'curves'),
              },
              {
                id: 'layer-adj-gradient-map',
                label: 'Gradient Map...',
                onClick: () => handleOpenAdjustmentModal(undefined, 'gradient-map'),
              },
              {
                id: 'layer-adj-levels',
                label: 'Levels...',
                onClick: () => handleOpenAdjustmentModal(undefined, 'levels'),
              },
              {
                id: 'layer-adj-color-balance',
                label: 'Color Balance...',
                onClick: () => handleOpenAdjustmentModal(undefined, 'color-balance'),
              },
            ],
          },
          {
            id: 'layer-mask-submenu',
            label: 'Layer Mask',
            disabled: !hasOpenDocument || !activeLayer || activeLayer.type === 'folder',
            submenu: [
              {
                id: 'layer-mask-add',
                label: activeLayer?.maskCanvas
                  ? 'Mask Already Present'
                  : 'Add Layer Mask (Reveal All)',
                disabled: Boolean(activeLayer?.maskCanvas),
                onClick: () => addLayerMask(activeLayerId),
              },
              {
                id: 'layer-mask-delete',
                label: 'Delete Layer Mask',
                danger: true,
                disabled: !activeLayer?.maskCanvas,
                onClick: () => removeLayerMask(activeLayerId),
              },
              {
                id: 'layer-mask-toggle',
                label:
                  activeLayer?.maskEnabled === false ? 'Enable Layer Mask' : 'Disable Layer Mask',
                disabled: !activeLayer?.maskCanvas,
                onClick: () => toggleLayerMask(activeLayerId),
              },
              {
                id: 'layer-mask-link',
                label:
                  activeLayer?.maskLinked === false
                    ? 'Link Mask to Layer'
                    : 'Unlink Mask from Layer',
                disabled: !activeLayer?.maskCanvas,
                onClick: () => toggleMaskLinked(activeLayerId),
              },
            ],
          },
          {
            id: 'layer-new-frame-folder',
            label: 'New Frame Border Folder',
            disabled: !hasOpenDocument || !handleAddDefaultFrameFolder,
            onClick: () => handleAddDefaultFrameFolder?.(),
          },
          {
            id: 'layer-rasterize',
            label: 'Rasterize Layer',
            disabled:
              !hasOpenDocument ||
              !activeLayer ||
              (activeLayer.type !== 'text' &&
                activeLayer.type !== 'balloon' &&
                activeLayer.type !== 'vector'),
            onClick: () => activeLayer && handleRasterizeLayer?.(activeLayer.id),
          },
          {
            id: 'layer-duplicate',
            label: 'Duplicate Layer',
            shortcut: 'Ctrl+J',
            disabled: !hasOpenDocument || !activeLayer,
            onClick: () => duplicateLayer(activeLayerId),
          },
          {
            id: 'layer-merge-down',
            label: 'Merge with Layer Below',
            disabled: !hasOpenDocument || !activeLayer || activeLayer.type !== 'raster' || layers.length <= 1,
            onClick: handleMergeDown,
          },
          {
            id: 'layer-merge-folder',
            label: 'Merge Folder',
            disabled:
              !hasOpenDocument ||
              !activeLayer ||
              !isFolderLikeLayer(activeLayer) ||
              activeLayer.locked ||
              !handleMergeFolder,
            onClick: () => activeLayer && handleMergeFolder?.(activeLayer.id),
          },
          { id: 'layer-div-effects', label: '', divider: true },
          {
            id: 'layer-styles',
            label: 'Layer Style (Stroke, Shadow, Glow)...',
            disabled:
              !hasOpenDocument ||
              !activeLayer ||
              isFolderLikeLayer(activeLayer) ||
              activeLayer.type === 'adjustment',
            onClick: () => handleOpenLayerStylesModal(activeLayerId),
          },
          {
            id: 'layer-toggle-tone',
            label: activeLayer?.toneEnabled
              ? 'Disable Screentone'
              : 'Enable Screentone',
            disabled: !hasOpenDocument || !activeLayer || isFolderLikeLayer(activeLayer) || !toggleTone,
            onClick: () => toggleTone?.(activeLayerId),
          },
          {
            id: 'layer-toggle-tint',
            label: activeLayer?.layerColorEnabled
              ? 'Disable Layer Color (Tint)'
              : 'Enable Layer Color (Tint)',
            disabled: !hasOpenDocument || !activeLayer || isFolderLikeLayer(activeLayer),
            onClick: () => toggleLayerColor(activeLayerId),
          },
          {
            id: 'layer-convert-submenu',
            label: 'Convert Expression Color',
            disabled: !hasOpenDocument || !activeLayer || isFolderLikeLayer(activeLayer),
            submenu: [
              {
                id: 'layer-convert-color',
                label: 'Color (RGB)',
                onClick: () => handleConvertLayer(activeLayerId, 'color'),
              },
              {
                id: 'layer-convert-gray',
                label: 'Gray (Grayscale)',
                onClick: () => handleConvertLayer(activeLayerId, 'gray'),
              },
              {
                id: 'layer-convert-monochrome',
                label: 'Monochrome (1-bit B&W)',
                onClick: () => handleConvertLayer(activeLayerId, 'monochrome'),
              },
            ],
          },
          { id: 'layer-div-ruler', label: '', divider: true },
          {
            id: 'layer-perspective-ruler',
            label: 'Perspective Ruler',
            disabled: !hasOpenDocument,
            submenu: !perspectiveRuler
              ? [
                  {
                    id: 'layer-add-ruler-1p',
                    label: 'Add 1-Point Perspective Ruler',
                    onClick: () => {
                      documentStoreActions.setPerspectiveRuler(
                        createDefaultPerspectiveRuler('1-point', dimensions)
                      );
                      showToast('1-Point Perspective Ruler added to canvas');
                    },
                  },
                  {
                    id: 'layer-add-ruler-2p',
                    label: 'Add 2-Point Perspective Ruler',
                    onClick: () => {
                      documentStoreActions.setPerspectiveRuler(
                        createDefaultPerspectiveRuler('2-point', dimensions)
                      );
                      showToast('2-Point Perspective Ruler added to canvas');
                    },
                  },
                  {
                    id: 'layer-add-ruler-3p-birds',
                    label: "Add 3-Point Perspective Ruler (Bird's-Eye)",
                    onClick: () => {
                      documentStoreActions.setPerspectiveRuler(
                        createDefaultPerspectiveRuler('3-point', dimensions)
                      );
                      showToast("3-Point Perspective Ruler (Bird's-Eye) added to canvas");
                    },
                  },
                  {
                    id: 'layer-add-ruler-3p-worms',
                    label: "Add 3-Point Perspective Ruler (Worm's-Eye)",
                    onClick: () => {
                      const base = createDefaultPerspectiveRuler('3-point', dimensions);
                      documentStoreActions.setPerspectiveRuler(
                        applyWormsEyePreset(base, dimensions)
                      );
                      showToast("3-Point Perspective Ruler (Worm's-Eye) added to canvas");
                    },
                  },
                ]
              : [
                  {
                    id: 'layer-remove-ruler',
                    label: 'Remove Perspective Ruler from Canvas',
                    danger: true,
                    onClick: () => {
                      documentStoreActions.setPerspectiveRuler(null);
                      showToast('Removed perspective ruler from canvas');
                    },
                  },
                ],
          },
          { id: 'layer-div-delete', label: '', divider: true },
          {
            id: 'layer-delete',
            label: 'Delete Layer',
            danger: true,
            disabled: !hasOpenDocument || layers.length <= 1,
            onClick: () => deleteLayer(activeLayerId),
          },
        ],
      },
      {
        id: 'filter',
        label: 'Filter',
        items: [
          {
            id: 'filter-gaussian-blur',
            label: 'Gaussian Blur...',
            disabled:
              !hasOpenDocument || !activeLayer || activeLayer.type !== 'raster' || activeLayer.locked,
            onClick: () => uiStoreActions.openFilterModal('gaussian-blur'),
          },
          {
            id: 'filter-motion-blur',
            label: 'Motion Blur...',
            disabled:
              !hasOpenDocument || !activeLayer || activeLayer.type !== 'raster' || activeLayer.locked,
            onClick: () => uiStoreActions.openFilterModal('motion-blur'),
          },
          {
            id: 'filter-unsharp-mask',
            label: 'Unsharp Mask...',
            disabled:
              !hasOpenDocument || !activeLayer || activeLayer.type !== 'raster' || activeLayer.locked,
            onClick: () => uiStoreActions.openFilterModal('unsharp-mask'),
          },
          {
            id: 'filter-film-grain',
            label: 'Film Grain...',
            disabled:
              !hasOpenDocument || !activeLayer || activeLayer.type !== 'raster' || activeLayer.locked,
            onClick: () => uiStoreActions.openFilterModal('film-grain'),
          },
        ],
      },
      {
        id: 'ruler',
        label: 'Ruler',
        items: !perspectiveRuler
          ? [
              {
                id: 'ruler-add-1p',
                label: 'Add 1-Point Perspective Ruler',
                disabled: !hasOpenDocument,
                onClick: () => {
                  documentStoreActions.setPerspectiveRuler(
                    createDefaultPerspectiveRuler('1-point', dimensions)
                  );
                  showToast('1-Point Perspective Ruler added to canvas');
                },
              },
              {
                id: 'ruler-add-2p',
                label: 'Add 2-Point Perspective Ruler',
                disabled: !hasOpenDocument,
                onClick: () => {
                  documentStoreActions.setPerspectiveRuler(
                    createDefaultPerspectiveRuler('2-point', dimensions)
                  );
                  showToast('2-Point Perspective Ruler added to canvas');
                },
              },
              {
                id: 'ruler-add-3p-birds',
                label: "Add 3-Point Perspective Ruler (Bird's-Eye)",
                disabled: !hasOpenDocument,
                onClick: () => {
                  documentStoreActions.setPerspectiveRuler(
                    createDefaultPerspectiveRuler('3-point', dimensions)
                  );
                  showToast("3-Point Perspective Ruler (Bird's-Eye) added to canvas");
                },
              },
              {
                id: 'ruler-add-3p-worms',
                label: "Add 3-Point Perspective Ruler (Worm's-Eye)",
                disabled: !hasOpenDocument,
                onClick: () => {
                  const base = createDefaultPerspectiveRuler('3-point', dimensions);
                  documentStoreActions.setPerspectiveRuler(
                    applyWormsEyePreset(base, dimensions)
                  );
                  showToast("3-Point Perspective Ruler (Worm's-Eye) added to canvas");
                },
              },
            ]
          : [
              {
                id: 'ruler-toggle-visibility',
                label: perspectiveRuler.enabled
                  ? 'Hide Perspective Ruler'
                  : 'Show Perspective Ruler',
                shortcut: 'Ctrl+Shift+R',
                disabled: !hasOpenDocument,
                onClick: () =>
                  documentStoreActions.setPerspectiveRuler((prev) =>
                    prev ? { ...prev, enabled: !prev.enabled } : null
                  ),
              },
              {
                id: 'ruler-toggle-snap',
                label: perspectiveRuler.snapEnabled ? 'Disable Snapping' : 'Enable Snapping',
                shortcut: 'Ctrl+Shift+P',
                disabled: !hasOpenDocument,
                onClick: () =>
                  documentStoreActions.setPerspectiveRuler((prev) =>
                    prev ? { ...prev, snapEnabled: !prev.snapEnabled } : null
                  ),
              },
              {
                id: 'ruler-toggle-lock',
                label: perspectiveRuler.locked
                  ? 'Unlock Handles (Edit Mode)'
                  : 'Lock Handles (Freeze for Inking)',
                disabled: !hasOpenDocument,
                onClick: () =>
                  documentStoreActions.setPerspectiveRuler((prev) =>
                    prev ? { ...prev, locked: !prev.locked } : null
                  ),
              },
              {
                id: 'ruler-line-count',
                label: `Guide Rays (${perspectiveRuler.guideRayCount || 6} lines)`,
                disabled: !hasOpenDocument,
                submenu: [2, 4, 6, 8, 12, 16].map((count) => ({
                  id: `ruler-rays-${count}`,
                  label: `${count} Rays per VP`,
                  checked: (perspectiveRuler.guideRayCount || 6) === count,
                  onClick: () =>
                    documentStoreActions.setPerspectiveRuler((prev) =>
                      prev ? { ...prev, guideRayCount: count } : null
                    ),
                })),
              },
              {
                id: 'ruler-presets',
                label: 'Change Perspective Preset',
                disabled: !hasOpenDocument,
                submenu: [
                  {
                    id: 'ruler-preset-1p',
                    label: '1-Point Perspective (Center)',
                    onClick: () => {
                      const next = createDefaultPerspectiveRuler('1-point', dimensions);
                      next.snapEnabled = perspectiveRuler.snapEnabled;
                      next.locked = perspectiveRuler.locked;
                      next.guideRayCount = perspectiveRuler.guideRayCount;
                      documentStoreActions.setPerspectiveRuler(next);
                    },
                  },
                  {
                    id: 'ruler-preset-2p',
                    label: '2-Point Perspective (Wide Street)',
                    onClick: () => {
                      const next = createDefaultPerspectiveRuler('2-point', dimensions);
                      next.snapEnabled = perspectiveRuler.snapEnabled;
                      next.locked = perspectiveRuler.locked;
                      next.guideRayCount = perspectiveRuler.guideRayCount;
                      documentStoreActions.setPerspectiveRuler(next);
                    },
                  },
                  {
                    id: 'ruler-preset-3p-birds',
                    label: "3-Point Perspective (Bird's-Eye)",
                    onClick: () => {
                      const next = createDefaultPerspectiveRuler('3-point', dimensions);
                      next.snapEnabled = perspectiveRuler.snapEnabled;
                      next.locked = perspectiveRuler.locked;
                      next.guideRayCount = perspectiveRuler.guideRayCount;
                      documentStoreActions.setPerspectiveRuler(next);
                    },
                  },
                  {
                    id: 'ruler-preset-3p-worms',
                    label: "3-Point Perspective (Worm's-Eye)",
                    onClick: () => {
                      const base = createDefaultPerspectiveRuler('3-point', dimensions);
                      base.guideRayCount = perspectiveRuler.guideRayCount;
                      documentStoreActions.setPerspectiveRuler(
                        applyWormsEyePreset(base, dimensions)
                      );
                    },
                  },
                ],
              },
              { id: 'ruler-div-remove', label: '', divider: true },
              {
                id: 'ruler-remove',
                label: 'Remove Perspective Ruler from Canvas',
                danger: true,
                disabled: !hasOpenDocument,
                onClick: () => {
                  documentStoreActions.setPerspectiveRuler(null);
                  showToast('Removed perspective ruler from canvas');
                },
              },
            ],
      },
      {
        id: 'view',
        label: 'View',
        items: [
          {
            id: 'view-zoom-in',
            label: 'Zoom In',
            shortcut: 'Ctrl++',
            disabled: !hasOpenDocument,
            onClick: zoomIn,
          },
          {
            id: 'view-zoom-out',
            label: 'Zoom Out',
            shortcut: 'Ctrl+-',
            disabled: !hasOpenDocument,
            onClick: zoomOut,
          },
          {
            id: 'view-reset-zoom',
            label: 'Reset Zoom & Center',
            shortcut: 'Ctrl+0',
            disabled: !hasOpenDocument,
            onClick: resetZoomAndCenter,
          },
          {
            id: 'view-zoom-100',
            label: 'Reset Zoom to 100%',
            shortcut: 'Ctrl+1',
            disabled: !hasOpenDocument,
            onClick: resetZoomTo100,
          },
          {
            id: 'view-reset-rotation',
            label: 'Reset Rotation',
            shortcut: 'Ctrl+Alt+0',
            disabled: !hasOpenDocument,
            onClick: resetRotation,
          },
          { id: 'view-div-flip', label: '', divider: true },
          {
            id: 'view-flip-horizontal',
            label: 'Flip View Horizontal',
            shortcut: 'Shift+H',
            checked: flipX,
            disabled: !hasOpenDocument,
            onClick: toggleFlipHorizontal,
          },
          {
            id: 'view-flip-vertical',
            label: 'Flip View Vertical',
            shortcut: 'Shift+V',
            checked: flipY,
            disabled: !hasOpenDocument,
            onClick: toggleFlipVertical,
          },
          {
            id: 'view-reset-flip',
            label: 'Reset View Flip',
            disabled: !hasOpenDocument || (!flipX && !flipY),
            onClick: resetViewFlip,
          },
          { id: 'view-div-value-check', label: '', divider: true },
          {
            id: 'view-value-check',
            label: 'Value Check (Live B/W)',
            shortcut: 'Shift+Y',
            checked: valueCheckEnabled,
            disabled: !hasOpenDocument,
            onClick: () => {
              const enabled = documentStoreActions.toggleValueCheck();
              showToast(enabled ? 'Value Check (Live B/W): ON' : 'Value Check (Live B/W): OFF');
            },
          },
          {
            id: 'view-navigator-preview-mode',
            label: 'Navigator Preview Mode',
            disabled: !hasOpenDocument,
            submenu: [
              {
                id: 'view-nav-mode-color',
                label: 'Color',
                checked: navigatorPreviewMode === 'color',
                onClick: () => {
                  workspaceStoreActions.setNavigatorPreviewMode('color');
                  showToast('Navigator Preview: Color');
                },
              },
              {
                id: 'view-nav-mode-bw',
                label: 'Live B/W Tone Preview',
                checked: navigatorPreviewMode === 'bw',
                onClick: () => {
                  workspaceStoreActions.setNavigatorPreviewMode('bw');
                  showToast('Navigator Preview: Live B/W Tone');
                },
              },
              {
                id: 'view-nav-mode-split',
                label: 'Split View (Color | B/W)',
                shortcut: 'Alt+Shift+Y',
                checked: navigatorPreviewMode === 'split',
                onClick: () => {
                  workspaceStoreActions.setNavigatorPreviewMode('split');
                  showToast('Navigator Preview: Split View (Color | B/W)');
                },
              },
            ],
          },
          { id: 'view-div-ruler', label: '', divider: true },
          {
            id: 'view-straight-ruler',
            label: straightRuler?.enabled ? 'Hide Straight Ruler' : 'Straight Ruler',
            shortcut: 'R',
            checked: Boolean(straightRuler?.enabled),
            disabled: !hasOpenDocument,
            onClick: () => {
              const next = documentStoreActions.toggleStraightRuler();
              showToast(next.enabled ? 'Straight Ruler: ON' : 'Straight Ruler: OFF');
            },
          },
          {
            id: 'view-lock-straight-ruler',
            label: straightRuler?.locked ? 'Unlock Straight Ruler' : 'Lock Straight Ruler',
            checked: Boolean(straightRuler?.locked),
            disabled: !hasOpenDocument || !straightRuler?.enabled,
            onClick: () =>
              documentStoreActions.setStraightRuler((prev) =>
                prev ? { ...prev, locked: !prev.locked } : null
              ),
          },
          {
            id: 'view-toggle-ruler',
            label: perspectiveRuler?.enabled
              ? 'Hide Perspective Ruler'
              : 'Show Perspective Ruler',
            shortcut: 'Ctrl+Shift+R',
            disabled: !hasOpenDocument || !perspectiveRuler,
            onClick: () =>
              documentStoreActions.setPerspectiveRuler((prev) =>
                prev ? { ...prev, enabled: !prev.enabled } : null
              ),
          },
          {
            id: 'view-toggle-snap',
            label: perspectiveRuler?.snapEnabled
              ? 'Disable Perspective Snapping'
              : 'Enable Perspective Snapping',
            shortcut: 'Ctrl+Shift+P',
            disabled: !hasOpenDocument || !perspectiveRuler,
            onClick: () =>
              documentStoreActions.setPerspectiveRuler((prev) =>
                prev ? { ...prev, snapEnabled: !prev.snapEnabled } : null
              ),
          },
          { id: 'view-div-webtoon', label: '', divider: true },
          {
            id: 'view-webtoon-mode',
            label: isWebtoonMode
              ? 'Exit Webtoon Studio Mode'
              : 'Webtoon Studio Mode (9:16 Mockup)',
            disabled: !hasOpenDocument,
            onClick: () => uiStoreActions.toggleWebtoonMode(),
          },
          { id: 'view-div-soft-proof', label: '', divider: true },
          {
            id: 'view-proof-setup',
            label: 'Proof Setup',
            disabled: !hasOpenDocument,
            submenu: (
              [
                {
                  id: 'proof-setup-us-web',
                  label: 'Working CMYK - U.S. Web Coated (SWOP) v2',
                  standard: 'us-web-coated-swop' as CmykStandard,
                },
                {
                  id: 'proof-setup-japan',
                  label: 'Japan Color 2001 Coated',
                  standard: 'japan-color-2001' as CmykStandard,
                },
                {
                  id: 'proof-setup-iso',
                  label: 'ISO Coated v2 (ECI)',
                  standard: 'iso-coated-v2' as CmykStandard,
                },
              ] as const
            ).map((opt) => ({
              id: opt.id,
              label: opt.label,
              checked: softProofSettings.standard === opt.standard,
              onClick: () => documentStoreActions.setProofStandard(opt.standard),
            })),
          },
          {
            id: 'view-proof-colors',
            label: 'Proof Colors',
            shortcut: 'Ctrl+Alt+Y',
            checked: softProofSettings.enabled,
            disabled: !hasOpenDocument,
            onClick: () => documentStoreActions.toggleSoftProof(),
          },
          {
            id: 'view-gamut-warning',
            label: 'Gamut Warning',
            shortcut: 'Ctrl+Shift+Y',
            checked: softProofSettings.gamutWarning,
            disabled: !hasOpenDocument,
            onClick: () => documentStoreActions.toggleGamutWarning(),
          },
        ],
      },
      {
        id: 'manga',
        label: 'Manga',
        items: [
          {
            id: 'manga-effects-generator',
            label: 'Manga Effect Lines Generator...',
            disabled: !hasOpenDocument,
            onClick: () => uiStoreActions.setMangaEffectsModalOpen(true),
          },
          {
            id: 'manga-balloon-tool',
            label: 'Parametric Speech Balloon Tool',
            disabled: !hasOpenDocument,
            onClick: () => toolStoreActions.selectTool('balloon'),
          },
          {
            id: 'manga-correct-line',
            label: 'Correct Line (Vector Pinch/Width/Simplify)',
            disabled: !hasOpenDocument,
            onClick: () => toolStoreActions.selectTool('vector-edit'),
          },
          { id: 'manga-div-webtoon', label: '', divider: true },
          {
            id: 'manga-webtoon-toggle',
            label: isWebtoonMode
              ? 'Exit Webtoon Studio Mode'
              : 'Webtoon Studio Mode (9:16 Simulator)',
            disabled: !hasOpenDocument,
            onClick: () => uiStoreActions.toggleWebtoonMode(),
          },
          {
            id: 'manga-webtoon-export',
            label: 'Export Webtoon Chapter Slices (.zip)...',
            disabled: !hasOpenDocument,
            onClick: () => uiStoreActions.setWebtoonExportModalOpen(true),
          },
        ],
      },
      {
        id: 'animation',
        label: 'Animation',
        items: [
          {
            id: 'anim-toggle-timeline',
            label: activeAnimationTimeline
              ? 'Hide Animation Timeline'
              : 'Show Animation Timeline',
            shortcut: 'Ctrl+Alt+A',
            disabled: !hasOpenDocument,
            onClick: () => {
              if (activeAnimationTimeline) {
                handleUpdateAnimationTimeline(null);
              } else {
                handleUpdateAnimationTimeline(createDefaultAnimationTimeline(layers));
              }
            },
          },
          {
            id: 'anim-new-cel',
            label: 'Add Cel to Current Frame',
            shortcut: 'Alt+C',
            disabled: !hasOpenDocument || !activeAnimationTimeline,
            onClick: () => {
              if (activeAnimationTimeline) {
                handleAddAnimationCel(activeAnimationTimeline.currentFrame);
              }
            },
          },
          {
            id: 'anim-toggle-onion',
            label: activeAnimationTimeline?.onionSkin.enabled
              ? 'Disable Onion Skinning'
              : 'Enable Onion Skinning',
            disabled: !hasOpenDocument || !activeAnimationTimeline,
            onClick: () => {
              if (activeAnimationTimeline) {
                handleUpdateAnimationTimeline({
                  ...activeAnimationTimeline,
                  onionSkin: {
                    ...activeAnimationTimeline.onionSkin,
                    enabled: !activeAnimationTimeline.onionSkin.enabled,
                  },
                });
              }
            },
          },
        ],
      },
      {
        id: 'window',
        label: 'Window',
        items: [
          {
            id: 'window-workspace',
            label: 'Workspace',
            submenu: [
              ...BUILT_IN_WORKSPACE_PRESET_IDS.map((preset) => ({
                id: `window-preset-${preset}`,
                label: WORKSPACE_PRESET_LABELS[preset],
                checked: activePreset === preset && !activeSavedWorkspaceId,
                onClick: () => workspaceStoreActions.applyPreset(preset),
              })),
              ...(savedWorkspaces.length > 0
                ? [
                    { id: 'window-ws-div-saved', label: '', divider: true },
                    ...savedWorkspaces.map((ws) => ({
                      id: `window-saved-ws-${ws.id}`,
                      label: ws.name,
                      checked: activeSavedWorkspaceId === ws.id,
                      onClick: () => {
                        workspaceStoreActions.loadCustomWorkspace(ws.id);
                        showToast(`Loaded workspace "${ws.name}"`);
                      },
                    })),
                  ]
                : []),
              { id: 'window-ws-div-1', label: '', divider: true },
              {
                id: 'window-ws-left-handed',
                label: 'Left-Handed Workspace Mirror',
                checked: leftHandedMode,
                onClick: () => {
                  const next = workspaceStoreActions.toggleLeftHandedMode();
                  showToast(
                    next ? 'Left-Handed Workspace Mirror: ON' : 'Left-Handed Workspace Mirror: OFF'
                  );
                },
              },
              {
                id: 'window-ws-save-custom',
                label: 'Register Current Layout as Custom',
                onClick: () => {
                  workspaceStoreActions.saveAsCustomPreset();
                  showToast('Workspace saved to Custom preset');
                },
              },
              {
                id: 'window-ws-reset',
                label: 'Reset Workspace',
                onClick: () => {
                  workspaceStoreActions.resetWorkspace();
                  showToast('Workspace reset to preset defaults');
                },
              },
            ],
          },
          {
            id: 'window-palette-locks',
            label: 'Palette Locks',
            submenu: [
              {
                id: 'window-lock-all',
                label:
                  workspaceLocks.lockWidth && workspaceLocks.lockHeight && workspaceLocks.lockMove
                    ? 'Unlock All Palettes'
                    : 'Lock All Palettes',
                checked:
                  workspaceLocks.lockWidth && workspaceLocks.lockHeight && workspaceLocks.lockMove,
                onClick: () => {
                  const locked = workspaceStoreActions.toggleLockAllWorkspace();
                  showToast(locked ? 'All palette locks: ON' : 'All palette locks: OFF');
                },
              },
              { id: 'window-lock-div', label: '', divider: true },
              {
                id: 'window-lock-width',
                label: 'Lock Width',
                checked: workspaceLocks.lockWidth,
                onClick: () => workspaceStoreActions.toggleWorkspaceLock('lockWidth'),
              },
              {
                id: 'window-lock-height',
                label: 'Lock Height',
                checked: workspaceLocks.lockHeight,
                onClick: () => workspaceStoreActions.toggleWorkspaceLock('lockHeight'),
              },
              {
                id: 'window-lock-move',
                label: 'Lock Position / Move',
                checked: workspaceLocks.lockMove,
                onClick: () => workspaceStoreActions.toggleWorkspaceLock('lockMove'),
              },
            ],
          },
          {
            id: 'window-toggle-palettes',
            label: palettesHidden ? 'Show Palettes' : 'Hide Palettes',
            shortcut: 'Tab',
            checked: !palettesHidden,
            onClick: () => workspaceStoreActions.togglePalettesHidden(),
          },
          {
            id: 'window-toggle-quick-brushes',
            label: 'Quick-Access Brush Panel',
            shortcut: 'Shift+B',
            checked: quickBrushPanelVisible,
            onClick: () => workspaceStoreActions.toggleQuickBrushPanelVisible(),
          },
          { id: 'window-div-palettes', label: '', divider: true },
          ...ALL_DOCK_PANEL_IDS.map((pid) => ({
            id: `window-panel-${pid}`,
            label: DOCK_PANEL_META[pid].title,
            checked: visiblePanels.has(pid),
            onClick: () => workspaceStoreActions.togglePanelVisibility(pid),
          })),
          { id: 'window-div-bars', label: '', divider: true },
          {
            id: 'window-toggle-tool-options-bar',
            label: 'Contextual Tool Options Bar',
            checked: showToolOptionsBar,
            onClick: () => workspaceStoreActions.setShowToolOptionsBar(!showToolOptionsBar),
          },
          {
            id: 'window-toggle-command-bar',
            label: 'Command Bar',
            checked: showCommandBar,
            onClick: () => workspaceStoreActions.setShowCommandBar(!showCommandBar),
          },
          {
            id: 'window-toggle-doc-tabs',
            label: 'Document Tab Bar',
            checked: showDocumentTabs,
            onClick: () => workspaceStoreActions.setShowDocumentTabs(!showDocumentTabs),
          },
          {
            id: 'window-toggle-status-bar',
            label: 'Status Bar',
            checked: showStatusBar,
            onClick: () => workspaceStoreActions.setShowStatusBar(!showStatusBar),
          },
          { id: 'window-div-appearance', label: '', divider: true },
          {
            id: 'window-appearance-studio',
            label: 'Appearance Studio...',
            checked: isAppearanceStudioOpen,
            onClick: () => uiStoreActions.toggleAppearanceStudio(),
          },
        ],
      },
      {
        id: 'help',
        label: 'Help',
        items: [
          ...(isTauriEnvironment()
            ? [
                {
                  id: 'help-check-updates',
                  label: 'Check for Updates...',
                  onClick: () => {
                    updaterService.openUpdateModal();
                    const st = useUpdaterStore.getState().status;
                    if (st !== 'downloading' && st !== 'ready') {
                      void updaterService.checkForUpdates({ silent: false });
                    }
                  },
                },
                { id: 'help-div-1', label: '', divider: true },
              ]
            : []),
          ...COMMUNITY_LINKS.map((link) => ({
            id: `help-${link.id}`,
            label: link.menuLabel,
            icon: link.renderIcon(
              'w-3.5 h-3.5 text-ui-icon-muted group-hover:text-ui-primary transition-colors'
            ),
            href: link.url,
            onClick: () => {
              void openExternalUrl(link.url);
            },
          })),
          {
            id: 'help-issues',
            label: 'Report an Issue',
            icon: (
              <Bug className="w-3.5 h-3.5 text-ui-icon-muted group-hover:text-ui-primary transition-colors" />
            ),
            href: GITHUB_ISSUES_URL,
            onClick: () => {
              void openExternalUrl(GITHUB_ISSUES_URL);
            },
          },
          { id: 'help-div-discord', label: '', divider: true },
          {
            id: 'help-about',
            label: 'About Ink Studio',
            onClick: () => {
              uiStoreActions.setAboutModalOpen(true);
            },
          },
        ],
      },
    ],
    [
      activeAnimationTimeline,
      activeLayer,
      activeLayerId,
      activePreset,
      activeSavedWorkspaceId,
      addLayerMask,
      canRedo,
      canUndo,
      clearCanvas,
      deleteLayer,
      dimensions,
      duplicateLayer,
      flipX,
      flipY,
      handleAddAnimationCel,
      handleAddDefaultFrameFolder,
      handleAddLayer,
      handleApplyReverseGradient,
      handleClearActiveLayer,
      handleClearSelection,
      handleContractSelection,
      handleConvertLayer,
      handleCopySelectedLayer,
      handleCopySelection,
      handleCutSelection,
      handleDeleteOutsideSelection,
      handleDeleteSelectedLayer,
      handleDeselect,
      handleExpandSelection,
      handleExportImage,
      handleFeatherSelection,
      handleFillScreentone,
      handleFillSelectionColor,
      handleInvertSelection,
      handleMergeDown,
      handleMergeFolder,
      handleMoveSelectionToNewLayer,
      handleOpenAdjustmentModal,
      handleOpenLayerStylesModal,
      handleOpenTonalModal,
      handlePasteSelectedLayer,
      handleRasterizeLayer,
      handleSave,
      handleSaveAs,
      handleSelectAll,
      handleStartTransform,
      handleToggleTimelapseRecording,
      handleTriggerImport3DFile,
      handleTriggerOpenFile,
      handleTriggerPasteFromFile,
      handleUndo,
      handleUpdateAnimationTimeline,
      hasOpenDocument,
      isAppearanceStudioOpen,
      isTimelapseRecording,
      isWebtoonMode,
      layers,
      leftHandedMode,
      navigatorPreviewMode,
      palettesHidden,
      quickBrushPanelVisible,
      perspectiveRuler,
      savedWorkspaces,
      straightRuler,
      redo,
      removeLayerMask,
      resetRotation,
      resetViewFlip,
      resetZoomAndCenter,
      resetZoomTo100,
      selection,
      showCommandBar,
      showDocumentTabs,
      showStatusBar,
      showToolOptionsBar,
      showToast,
      softProofSettings.enabled,
      softProofSettings.gamutWarning,
      softProofSettings.standard,
      toggleFlipHorizontal,
      toggleFlipVertical,
      toggleLayerColor,
      toggleLayerMask,
      toggleMaskLinked,
      toggleTone,
      valueCheckEnabled,
      visiblePanels,
      workspaceLocks,
      zoomIn,
      zoomOut,
    ]
  );
}
