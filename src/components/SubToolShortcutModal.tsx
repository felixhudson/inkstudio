import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Keyboard, Trash2, X } from 'lucide-react';
import {
  CommandDefinition,
  formatShortcutFromEvent,
  formatShortcutLabel,
  getOsModifierDisplayName,
  findShortcutConflicts,
} from '../utils/shortcutManager';
import {
  acquireNativeOsHotkeyRecording,
  subscribeNativeOsHotkeys,
} from '../utils/nativeOsHotkeys';
import { ShortcutOverrides } from '../types/settings';

export interface SubToolShortcutModalProps {
  commandId: string;
  targetLabel: string;
  targetKind: 'subtool' | 'group';
  currentShortcut: string;
  shortcuts: ShortcutOverrides;
  allCommands: readonly CommandDefinition[];
  onAssign: (commandId: string, shortcut: string, clearConflictIds?: string[]) => void;
  onClear: (commandId: string) => void;
  onClose: () => void;
}

export const SubToolShortcutModal: React.FC<SubToolShortcutModalProps> = ({
  commandId,
  targetLabel,
  targetKind,
  currentShortcut,
  shortcuts,
  allCommands,
  onAssign,
  onClear,
  onClose,
}) => {
  const [osModifierPinned, setOsModifierPinned] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<{
    shortcut: string;
    conflicts: CommandDefinition[];
  } | null>(null);

  const osKeyName = getOsModifierDisplayName();

  useEffect(() => {
    const releaseNative = acquireNativeOsHotkeyRecording();

    const processCapture = (ev: {
      key: string;
      code?: string;
      ctrlKey?: boolean;
      metaKey?: boolean;
      shiftKey?: boolean;
      altKey?: boolean;
    }) => {
      if (
        ev.key === 'Escape' &&
        !ev.ctrlKey &&
        !ev.metaKey &&
        !ev.altKey &&
        !ev.shiftKey
      ) {
        onClose();
        return;
      }

      const captured = formatShortcutFromEvent({
        ...ev,
        metaKey: Boolean(ev.metaKey || osModifierPinned),
      });
      if (!captured) return;

      const conflicts = findShortcutConflicts(commandId, captured, shortcuts, allCommands);
      if (conflicts.length > 0) {
        setPendingConflict({ shortcut: captured, conflicts });
        return;
      }

      onAssign(commandId, captured);
      onClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      processCapture(e);
    };

    const unsubNative = subscribeNativeOsHotkeys((ev) => {
      if (ev.phase !== 'keydown' || ev.repeat) return;
      processCapture(ev);
    });

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      unsubNative();
      releaseNative();
    };
  }, [commandId, shortcuts, allCommands, osModifierPinned, onAssign, onClose]);

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Set Shortcut for ${targetLabel}`}
      data-testid="subtool-shortcut-modal"
      className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/65 p-4 select-none"
      onClick={onClose}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[340px] rounded-lg bg-[#202020] border border-white/[0.12] shadow-[0_24px_64px_rgba(0,0,0,0.85)] overflow-hidden text-xs text-[#e5e5e5]"
      >
        <div className="h-9 px-3 flex items-center justify-between bg-[#161616] border-b border-white/[0.08]">
          <div className="flex items-center gap-1.5 min-w-0">
            <Keyboard className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <span className="font-medium truncate">
              {targetKind === 'group' ? 'Group Shortcut' : 'Sub Tool Shortcut'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcut recorder"
            className="w-5 h-5 rounded flex items-center justify-center text-[#8a8a8a] hover:text-white hover:bg-[#2c2c2c] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-3.5 space-y-3">
          <div className="space-y-0.5">
            <div className="text-[11px] text-[#8a8a8a]">
              {targetKind === 'group' ? 'Sub Tool Group' : 'Sub Tool'}
            </div>
            <div className="text-xs font-medium text-[#f0f0f0] truncate">{targetLabel}</div>
          </div>

          <div className="rounded-md bg-[#161616] border border-[var(--accent-border)] px-3 py-3 text-center space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--accent)]">
              Press any key combination...
            </div>
            <div className="text-[10px] text-[#8a8a8a]">
              Supports Ctrl, {osKeyName}, Shift, Alt · Esc to cancel
            </div>
            {currentShortcut && (
              <div className="pt-1 text-[10px] text-[#9a9a9a]">
                Current:{' '}
                <span className="font-mono text-[#e5e5e5] bg-[#262626] px-1.5 py-0.5 rounded">
                  {formatShortcutLabel(currentShortcut)}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="subtool-shortcut-os-toggle"
              onClick={() => setOsModifierPinned((v) => !v)}
              aria-pressed={osModifierPinned}
              className={`px-2 py-1 rounded text-[10px] font-mono transition-colors cursor-pointer border ${
                osModifierPinned
                  ? 'bg-[var(--accent-subtle)] text-[var(--accent)] border-[var(--accent-border)] font-semibold'
                  : 'bg-[#161616] text-[#9a9a9a] border-white/[0.08] hover:text-[#e5e5e5] hover:bg-[#282828]'
              }`}
              title={`Toggle ${osKeyName} key modifier for the next key press`}
            >
              + {osKeyName} Key {osModifierPinned ? '(Active)' : ''}
            </button>

            {currentShortcut && (
              <button
                type="button"
                data-testid="subtool-shortcut-clear-btn"
                onClick={() => {
                  onClear(commandId);
                  onClose();
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-[#161616] hover:bg-rose-500/20 text-[#9a9a9a] hover:text-rose-300 text-[10px] cursor-pointer transition-colors"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
          </div>

          {pendingConflict && (
            <div className="p-2.5 rounded bg-amber-500/10 border border-amber-500/40 space-y-2 text-[11px]">
              <div className="flex items-start gap-2 text-amber-200">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400 mt-0.5" />
                <span>
                  <strong className="font-mono">
                    {formatShortcutLabel(pendingConflict.shortcut)}
                  </strong>{' '}
                  is already assigned to{' '}
                  <strong>{pendingConflict.conflicts.map((c) => c.label).join(', ')}</strong>.
                  Replace it?
                </span>
              </div>
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setPendingConflict(null)}
                  className="px-2 py-1 rounded bg-[#161616] text-[#e5e5e5] hover:bg-[#2c2c2c] cursor-pointer text-[10px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="subtool-shortcut-replace-btn"
                  onClick={() => {
                    onAssign(
                      commandId,
                      pendingConflict.shortcut,
                      pendingConflict.conflicts.map((c) => c.id)
                    );
                    onClose();
                  }}
                  className="px-2.5 py-1 rounded bg-amber-500 text-black font-medium cursor-pointer text-[10px]"
                >
                  Replace
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
