import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  MoreHorizontal,
  LayoutGrid,
  Copy,
  Check,
  Trash2,
  Pencil,
  Download,
  Upload,
  FolderPlus,
  RefreshCw,
  X,
} from 'lucide-react';
import { CanvasColorMode } from '../types/editor';
import { enforceColorMode } from '../utils/colorUtils';
import {
  useColorSetsStore,
  colorSetsStoreActions,
  SWATCH_COLUMN_OPTIONS,
  SwatchColumnCount,
  ColorSwatch,
  useToolStore,
  toolStoreActions,
  uiStoreActions,
} from '../stores';
import { IconButton } from './ui';

export interface ColorSetsPanelProps {
  colorMode?: CanvasColorMode;
  containerWidth?: number;
}

const ACTIVE_SWATCH_SHADOW = 'inset 0 0 0 1.5px #ffffff, inset 0 0 0 2.5px #111111';

function getSwatchHeightClass(columns: SwatchColumnCount): string {
  if (columns >= 5) return 'aspect-square min-h-[16px] max-h-[34px]';
  if (columns >= 3) return 'h-7';
  return 'h-6';
}

function clampPopoverPosition(
  anchorX: number,
  anchorY: number,
  menuWidth: number,
  menuHeight: number
): { left: number; top: number } {
  if (typeof window === 'undefined') return { left: anchorX, top: anchorY };
  const pad = 8;
  const left = Math.max(pad, Math.min(window.innerWidth - menuWidth - pad, anchorX));
  const top = Math.max(pad, Math.min(window.innerHeight - menuHeight - pad, anchorY));
  return { left, top };
}

export const ColorSetsPanel: React.FC<ColorSetsPanelProps> = React.memo(
  ({ colorMode = 'color', containerWidth = 224 }) => {
    const sets = useColorSetsStore((s) => s.sets);
    const activeSetId = useColorSetsStore((s) => s.activeSetId);
    const columns = useColorSetsStore((s) => s.setsColumns);
    const primaryColor = useToolStore((s) => s.primaryColor);

    const activeSet = sets.find((s) => s.id === activeSetId) ?? sets[0];
    const isNarrow = containerWidth < 138;

    // Inline create / rename state
    const [editMode, setEditMode] = useState<'create' | 'rename' | null>(null);
    const [editValue, setEditValue] = useState('');
    const editInputRef = useRef<HTMLInputElement | null>(null);

    // Set actions popover menu
    const [setMenuOpen, setSetMenuOpen] = useState(false);
    const [setMenuPos, setSetMenuPos] = useState<{ left: number; top: number } | null>(null);
    const setMenuBtnRef = useRef<HTMLButtonElement | null>(null);
    const setMenuRef = useRef<HTMLDivElement | null>(null);

    // Swatch right-click context menu
    const [swatchMenu, setSwatchMenu] = useState<{
      swatch: ColorSwatch;
      left: number;
      top: number;
    } | null>(null);
    const swatchMenuRef = useRef<HTMLDivElement | null>(null);

    // Drag-to-reorder state
    const [dragIndex, setDragIndex] = useState<number | null>(null);
    const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

    // Hidden file input for JSON import
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    // Auto-focus inline input when entering create/rename mode
    useEffect(() => {
      if (editMode) {
        editInputRef.current?.focus();
        editInputRef.current?.select();
      }
    }, [editMode]);

    // Dismiss set menu on outside click / Escape
    useEffect(() => {
      if (!setMenuOpen) return;
      const onPointerDown = (e: MouseEvent) => {
        const target = e.target as Node;
        if (setMenuRef.current?.contains(target) || setMenuBtnRef.current?.contains(target)) {
          return;
        }
        setSetMenuOpen(false);
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setSetMenuOpen(false);
      };
      window.addEventListener('mousedown', onPointerDown);
      window.addEventListener('keydown', onKeyDown);
      return () => {
        window.removeEventListener('mousedown', onPointerDown);
        window.removeEventListener('keydown', onKeyDown);
      };
    }, [setMenuOpen]);

    // Dismiss swatch context menu on outside click / Escape
    useEffect(() => {
      if (!swatchMenu) return;
      const onPointerDown = (e: MouseEvent) => {
        const target = e.target as Node;
        if (swatchMenuRef.current?.contains(target)) return;
        setSwatchMenu(null);
      };
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setSwatchMenu(null);
      };
      window.addEventListener('mousedown', onPointerDown);
      window.addEventListener('keydown', onKeyDown);
      return () => {
        window.removeEventListener('mousedown', onPointerDown);
        window.removeEventListener('keydown', onKeyDown);
      };
    }, [swatchMenu]);

    const openSetMenu = useCallback(() => {
      setSetMenuOpen((prev) => {
        if (!prev) {
          const rect = setMenuBtnRef.current?.getBoundingClientRect();
          if (rect) {
            setSetMenuPos(clampPopoverPosition(rect.right - 168, rect.bottom + 4, 168, 210));
          } else {
            setSetMenuPos({ left: 16, top: 64 });
          }
          return true;
        }
        return false;
      });
    }, []);

    const beginCreateSet = useCallback(() => {
      setSetMenuOpen(false);
      setEditValue(`Custom Set ${sets.length + 1}`);
      setEditMode('create');
    }, [sets.length]);

    const beginRenameSet = useCallback(() => {
      if (!activeSet) return;
      setSetMenuOpen(false);
      setEditValue(activeSet.name);
      setEditMode('rename');
    }, [activeSet]);

    const commitEdit = useCallback(() => {
      const trimmed = editValue.trim();
      if (!trimmed) {
        setEditMode(null);
        return;
      }
      if (editMode === 'create') {
        colorSetsStoreActions.createSet(trimmed);
      } else if (editMode === 'rename' && activeSet) {
        colorSetsStoreActions.renameSet(activeSet.id, trimmed);
      }
      setEditMode(null);
    }, [activeSet, editMode, editValue]);

    const handleDuplicateSet = useCallback(() => {
      if (!activeSet) return;
      colorSetsStoreActions.duplicateSet(activeSet.id);
      setSetMenuOpen(false);
    }, [activeSet]);

    const handleDeleteSet = useCallback(() => {
      if (!activeSet || sets.length <= 1) return;
      colorSetsStoreActions.deleteSet(activeSet.id);
      setSetMenuOpen(false);
    }, [activeSet, sets.length]);

    const handleExportSet = useCallback(() => {
      if (!activeSet) return;
      setSetMenuOpen(false);
      const json = colorSetsStoreActions.exportSetJson(activeSet.id);
      if (!json) return;
      try {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const safeFileName = activeSet.name
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, '-')
          .replace(/^-+|-+$/g, '');
        a.href = url;
        a.download = `${safeFileName || 'color-set'}.inkcolorset.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        uiStoreActions.showToast(`Exported color set "${activeSet.name}"`);
      } catch {
        // Fallback when Blob URLs are unavailable
        uiStoreActions.showToast('Could not export color set.');
      }
    }, [activeSet]);

    const handleTriggerImport = useCallback(() => {
      setSetMenuOpen(false);
      fileInputRef.current?.click();
    }, []);

    const handleImportFileChange = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const result = colorSetsStoreActions.importSetJson(text);
        if (result.ok) {
          uiStoreActions.showToast(
            `Imported "${result.set.name}" (${result.set.swatches.length} colors)`
          );
        } else {
          uiStoreActions.showToast(result.error);
        }
      } catch {
        uiStoreActions.showToast('Failed to read color set file.');
      }
    }, []);

    const handleAddCurrentColor = useCallback(() => {
      if (!activeSet) return;
      const effective =
        colorMode && colorMode !== 'color'
          ? enforceColorMode(primaryColor, colorMode)
          : primaryColor;
      colorSetsStoreActions.addSwatch(effective, { setId: activeSet.id });
    }, [activeSet, colorMode, primaryColor]);

    const handleSwatchClick = useCallback(
      (e: React.MouseEvent, swatch: ColorSwatch) => {
        if (e.altKey && activeSet) {
          e.preventDefault();
          colorSetsStoreActions.removeSwatch(activeSet.id, swatch.id);
          return;
        }
        toolStoreActions.setPrimaryColor(swatch.hex, true, colorMode);
      },
      [activeSet, colorMode]
    );

    const handleSwatchAuxClick = useCallback(
      (e: React.MouseEvent, swatch: ColorSwatch) => {
        if (e.button === 1) {
          e.preventDefault();
          toolStoreActions.setSecondaryColor(swatch.hex, true, colorMode);
        }
      },
      [colorMode]
    );

    const handleSwatchContextMenu = useCallback(
      (e: React.MouseEvent, swatch: ColorSwatch) => {
        e.preventDefault();
        e.stopPropagation();
        const pos = clampPopoverPosition(e.clientX, e.clientY, 172, 160);
        setSwatchMenu({ swatch, left: pos.left, top: pos.top });
      },
      []
    );

    const handleCopyHex = useCallback((hex: string) => {
      try {
        void navigator.clipboard?.writeText(hex.toUpperCase());
      } catch {
        // Ignore clipboard errors in restricted environments
      }
      uiStoreActions.showToast(`Copied ${hex.toUpperCase()}`);
      setSwatchMenu(null);
    }, []);

    const normalizedPrimary = primaryColor.toLowerCase();
    const swatchHeightClass = getSwatchHeightClass(columns);

    return (
      <div
        data-testid="color-sets-panel"
        className="flex flex-col h-full w-full min-h-0 select-none bg-ui-panel text-ui-primary overflow-hidden"
      >
        {/* Hidden JSON import input */}
        <input
          ref={fileInputRef}
          data-testid="color-sets-import-input"
          type="file"
          accept=".json,application/json"
          onChange={handleImportFileChange}
          className="hidden"
        />

        {/* Row 1: Set Selector + Management Menu */}
        <div className="h-7 px-1.5 flex items-center gap-1 shrink-0 bg-ui-header border-b border-ui-subtle">
          <select
            data-testid="color-sets-selector"
            aria-label="Active Color Set"
            value={activeSet?.id ?? ''}
            onChange={(e) => colorSetsStoreActions.selectSet(e.target.value)}
            className="flex-1 min-w-0 h-5 bg-ui-input text-ui-primary border border-ui-subtle hover:border-ui-default text-[11px] px-1.5 rounded-ui-xs cursor-pointer truncate"
          >
            {sets.map((set) => (
              <option key={set.id} value={set.id} className="bg-ui-elevated text-ui-primary">
                {set.name}
              </option>
            ))}
          </select>

          <button
            ref={setMenuBtnRef}
            type="button"
            data-testid="color-sets-menu-btn"
            onClick={openSetMenu}
            title="Color Set Actions"
            aria-label="Color Set Actions"
            aria-expanded={setMenuOpen}
            className="w-5 h-5 rounded-ui-xs flex items-center justify-center shrink-0 text-ui-icon-muted hover:text-ui-primary hover:bg-ui-control-hover transition-colors cursor-pointer"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Optional Inline Create / Rename Bar */}
        {editMode && (
          <div
            data-testid="color-sets-inline-editor"
            className="px-1.5 py-1 flex items-center gap-1 shrink-0 bg-ui-control border-b border-ui-subtle"
          >
            <input
              ref={editInputRef}
              data-testid="color-sets-name-input"
              type="text"
              value={editValue}
              maxLength={48}
              placeholder={editMode === 'create' ? 'New set name...' : 'Set name...'}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitEdit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditMode(null);
                }
              }}
              className="flex-1 min-w-0 h-5 px-1.5 text-[11px] bg-ui-input text-ui-primary border border-ui-default focus:border-ui-focus rounded-ui-xs"
            />
            <IconButton
              size="xs"
              data-testid="color-sets-name-confirm"
              onClick={commitEdit}
              title="Confirm"
              icon={<Check className="w-3 h-3 text-ui-success" />}
            />
            <IconButton
              size="xs"
              data-testid="color-sets-name-cancel"
              onClick={() => setEditMode(null)}
              title="Cancel"
              icon={<X className="w-3 h-3" />}
            />
          </div>
        )}

        {/* Row 2: Add Primary Swatch + Count + Column Width Selector (1..8) */}
        <div className="h-6 px-1.5 flex items-center justify-between gap-1 shrink-0 bg-ui-panel border-b border-ui-subtle">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              data-testid="color-sets-add-swatch"
              onClick={handleAddCurrentColor}
              title={`Add active color (${primaryColor.toUpperCase()}) to "${activeSet?.name ?? 'Set'}"`}
              aria-label="Add current color to set"
              className="h-4.5 px-1 rounded-ui-xs flex items-center gap-1 bg-ui-control hover:bg-ui-control-hover border border-ui-subtle text-ui-secondary hover:text-ui-primary transition-colors cursor-pointer shrink-0"
            >
              <span
                className="w-2.5 h-2.5 rounded-[2px] border border-ui-strong shrink-0"
                style={{ backgroundColor: primaryColor }}
              />
              <Plus className="w-2.5 h-2.5" />
            </button>

            {!isNarrow && (
              <span className="text-[10px] font-ui-mono tabular-nums text-ui-muted truncate">
                {activeSet?.swatches.length ?? 0}
              </span>
            )}
          </div>

          <label
            className="flex items-center gap-1 shrink-0 text-ui-muted"
            title="Swatches per row (1–8)"
          >
            {!isNarrow && <LayoutGrid className="w-2.5 h-2.5 text-ui-icon-muted shrink-0" />}
            <select
              data-testid="color-sets-columns-select"
              aria-label="Color Sets columns"
              value={columns}
              onChange={(e) =>
                colorSetsStoreActions.setSetsColumns(
                  Number(e.target.value) as SwatchColumnCount
                )
              }
              className="h-4.5 bg-ui-input text-ui-primary border border-ui-subtle hover:border-ui-default font-ui-mono tabular-nums text-[10px] px-1 rounded-ui-xs cursor-pointer"
            >
              {SWATCH_COLUMN_OPTIONS.map((n) => (
                <option key={n} value={n} className="bg-ui-elevated text-ui-primary">
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Swatch Grid */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-1.5">
          {!activeSet || activeSet.swatches.length === 0 ? (
            <div className="h-full min-h-[72px] flex flex-col items-center justify-center gap-1.5 text-center px-2 text-ui-muted">
              <span className="text-[11px]">Empty color set</span>
              <button
                type="button"
                onClick={handleAddCurrentColor}
                className="px-2 py-0.5 rounded-ui-xs bg-ui-control hover:bg-ui-control-hover border border-ui-subtle text-[10px] text-ui-primary cursor-pointer transition-colors"
              >
                + Add {primaryColor.toUpperCase()}
              </button>
            </div>
          ) : (
            <div
              data-testid="color-sets-grid"
              data-columns={columns}
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
              className="grid w-full border-t border-l border-ui-subtle"
            >
              {activeSet.swatches.map((swatch, idx) => {
                const isActive = swatch.hex.toLowerCase() === normalizedPrimary;
                const isDragTarget = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;
                const label = swatch.name
                  ? `${swatch.name} (${swatch.hex.toUpperCase()})`
                  : swatch.hex.toUpperCase();

                return (
                  <button
                    key={swatch.id}
                    type="button"
                    draggable
                    data-testid={`color-set-swatch-${idx}`}
                    data-hex={swatch.hex}
                    data-active={isActive ? 'true' : undefined}
                    aria-label={label}
                    aria-pressed={isActive}
                    title={`${label} — Click: Primary · Middle: Secondary · Right-click: Menu · Alt+Click: Remove`}
                    onClick={(e) => handleSwatchClick(e, swatch)}
                    onAuxClick={(e) => handleSwatchAuxClick(e, swatch)}
                    onContextMenu={(e) => handleSwatchContextMenu(e, swatch)}
                    onDragStart={(e) => {
                      setDragIndex(idx);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(idx));
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverIndex !== idx) setDragOverIndex(idx);
                    }}
                    onDragLeave={() => {
                      if (dragOverIndex === idx) setDragOverIndex(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const from =
                        dragIndex !== null
                          ? dragIndex
                          : Number.parseInt(e.dataTransfer.getData('text/plain'), 10);
                      if (Number.isFinite(from) && from !== idx) {
                        colorSetsStoreActions.reorderSwatch(activeSet.id, from, idx);
                      }
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    style={{
                      backgroundColor: swatch.hex,
                      boxShadow: isActive ? ACTIVE_SWATCH_SHADOW : undefined,
                    }}
                    className={`relative w-full ${swatchHeightClass} border-r border-b border-ui-subtle cursor-pointer transition-opacity focus:outline-none focus-visible:z-20 focus-visible:ring-1 focus-visible:ring-ui-focus ${
                      isActive ? 'z-10' : 'hover:z-10'
                    } ${dragIndex === idx ? 'opacity-45' : ''} ${
                      isDragTarget ? 'ring-1 ring-inset ring-ui-accent z-20' : ''
                    }`}
                  />
                );
              })}
            </div>
          )}
        </div>

        {/* Portaled Set Management Menu */}
        {setMenuOpen &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={setMenuRef}
              data-testid="color-sets-menu-popover"
              style={{
                position: 'fixed',
                left: setMenuPos?.left ?? 16,
                top: setMenuPos?.top ?? 64,
              }}
              className="w-44 rounded-ui-md shadow-ui-popover p-1 z-[1000] text-[11px] bg-ui-elevated border border-ui-default text-ui-primary"
            >
              <button
                type="button"
                data-testid="color-sets-action-new"
                onClick={beginCreateSet}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded-ui-sm hover:bg-ui-control-hover cursor-pointer text-left"
              >
                <FolderPlus className="w-3 h-3 text-ui-icon-muted" />
                <span>New Color Set</span>
              </button>

              <button
                type="button"
                data-testid="color-sets-action-rename"
                onClick={beginRenameSet}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded-ui-sm hover:bg-ui-control-hover cursor-pointer text-left"
              >
                <Pencil className="w-3 h-3 text-ui-icon-muted" />
                <span>Rename Set</span>
              </button>

              <button
                type="button"
                data-testid="color-sets-action-duplicate"
                onClick={handleDuplicateSet}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded-ui-sm hover:bg-ui-control-hover cursor-pointer text-left"
              >
                <Copy className="w-3 h-3 text-ui-icon-muted" />
                <span>Duplicate Set</span>
              </button>

              <div className="my-1 border-t border-ui-subtle" />

              <button
                type="button"
                data-testid="color-sets-action-import"
                onClick={handleTriggerImport}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded-ui-sm hover:bg-ui-control-hover cursor-pointer text-left"
              >
                <Upload className="w-3 h-3 text-ui-icon-muted" />
                <span>Import Set (JSON)...</span>
              </button>

              <button
                type="button"
                data-testid="color-sets-action-export"
                onClick={handleExportSet}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded-ui-sm hover:bg-ui-control-hover cursor-pointer text-left"
              >
                <Download className="w-3 h-3 text-ui-icon-muted" />
                <span>Export Set (JSON)...</span>
              </button>

              <div className="my-1 border-t border-ui-subtle" />

              <button
                type="button"
                data-testid="color-sets-action-delete"
                disabled={sets.length <= 1}
                onClick={handleDeleteSet}
                className={`w-full flex items-center gap-1.5 px-2 py-1 rounded-ui-sm text-left ${
                  sets.length <= 1
                    ? 'text-ui-disabled cursor-not-allowed'
                    : 'text-ui-danger hover:bg-ui-danger/15 cursor-pointer'
                }`}
              >
                <Trash2 className="w-3 h-3" />
                <span>Delete Set</span>
              </button>
            </div>,
            document.body
          )}

        {/* Portaled Swatch Context Menu */}
        {swatchMenu &&
          activeSet &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={swatchMenuRef}
              data-testid="color-set-swatch-context-menu"
              style={{
                position: 'fixed',
                left: swatchMenu.left,
                top: swatchMenu.top,
              }}
              className="w-44 rounded-ui-md shadow-ui-popover p-1 z-[1000] text-[11px] bg-ui-elevated border border-ui-default text-ui-primary"
            >
              <div className="px-2 py-0.5 flex items-center gap-1.5 text-[10px] text-ui-muted">
                <span
                  className="w-2.5 h-2.5 rounded-[2px] border border-ui-strong shrink-0"
                  style={{ backgroundColor: swatchMenu.swatch.hex }}
                />
                <span className="font-ui-mono tabular-nums uppercase truncate">
                  {swatchMenu.swatch.hex}
                </span>
              </div>
              <div className="my-0.5 border-t border-ui-subtle" />

              <button
                type="button"
                data-testid="swatch-ctx-set-secondary"
                onClick={() => {
                  toolStoreActions.setSecondaryColor(swatchMenu.swatch.hex, true, colorMode);
                  setSwatchMenu(null);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded-ui-sm hover:bg-ui-control-hover cursor-pointer text-left"
              >
                <span>Set Secondary Color</span>
              </button>

              <button
                type="button"
                data-testid="swatch-ctx-replace"
                onClick={() => {
                  const effective =
                    colorMode && colorMode !== 'color'
                      ? enforceColorMode(primaryColor, colorMode)
                      : primaryColor;
                  colorSetsStoreActions.replaceSwatch(
                    activeSet.id,
                    swatchMenu.swatch.id,
                    effective
                  );
                  setSwatchMenu(null);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded-ui-sm hover:bg-ui-control-hover cursor-pointer text-left"
              >
                <RefreshCw className="w-3 h-3 text-ui-icon-muted" />
                <span>Replace with Primary</span>
              </button>

              <button
                type="button"
                data-testid="swatch-ctx-copy"
                onClick={() => handleCopyHex(swatchMenu.swatch.hex)}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded-ui-sm hover:bg-ui-control-hover cursor-pointer text-left"
              >
                <Copy className="w-3 h-3 text-ui-icon-muted" />
                <span>Copy Hex</span>
              </button>

              <div className="my-0.5 border-t border-ui-subtle" />

              <button
                type="button"
                data-testid="swatch-ctx-delete"
                onClick={() => {
                  colorSetsStoreActions.removeSwatch(activeSet.id, swatchMenu.swatch.id);
                  setSwatchMenu(null);
                }}
                className="w-full flex items-center gap-1.5 px-2 py-1 rounded-ui-sm hover:bg-ui-danger/15 text-ui-danger cursor-pointer text-left"
              >
                <Trash2 className="w-3 h-3" />
                <span>Delete Swatch</span>
              </button>
            </div>,
            document.body
          )}
      </div>
    );
  }
);

ColorSetsPanel.displayName = 'ColorSetsPanel';
