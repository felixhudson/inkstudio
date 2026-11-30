import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Film,
  Circle,
  Square,
  Download,
  Trash2,
  Play,
  Pause,
  Loader2,
} from 'lucide-react';
import {
  globalTimelapseManager,
  TimelapseAspectRatio,
  TimelapseDurationPreset,
  TimelapseResolution,
} from '../utils/timelapseEngine';
import { downloadFile } from '../utils/saveManager';
import { documentStoreActions } from '../stores';

interface TimelapseExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  documentId: string | null;
  documentName: string;
  onCaptureNow?: () => void;
  showToast?: (msg: string) => void;
}

export const TimelapseExportModal: React.FC<TimelapseExportModalProps> = ({
  isOpen,
  onClose,
  documentId,
  documentName,
  onCaptureNow,
  showToast,
}) => {
  const [duration, setDuration] = useState<TimelapseDurationPreset>('30s');
  const [aspectRatio, setAspectRatio] = useState<TimelapseAspectRatio>('original');
  const [resolution, setResolution] = useState<TimelapseResolution>('1080p');
  const [backgroundColor, setBackgroundColor] = useState<'#ffffff' | '#141414'>('#ffffff');
  const [preferFfmpeg, setPreferFfmpeg] = useState(false);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(false);

  const [stats, setStats] = useState(() => globalTimelapseManager.getStats(documentId));
  const [previewIdx, setPreviewIdx] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const previewUrlRef = useRef<string | null>(null);

  // Reset scrubber state when switching active documents
  useEffect(() => {
    setPreviewIdx(0);
    setIsPlayingPreview(false);
  }, [documentId]);

  useEffect(() => {
    if (!isOpen) return;
    setStats(globalTimelapseManager.getStats(documentId));
    globalTimelapseManager.checkFfmpegAvailable().then((ok) => {
      setFfmpegAvailable(ok);
      if (ok) setPreferFfmpeg(true);
    });
    const unsub = globalTimelapseManager.subscribe(() => {
      setStats(globalTimelapseManager.getStats(documentId));
    });
    return () => {
      unsub();
      setIsPlayingPreview(false);
    };
  }, [isOpen, documentId]);

  // Load current preview frame blob
  useEffect(() => {
    if (!isOpen || !documentId) return;
    const frames = globalTimelapseManager.getFrames(documentId);
    if (frames.length === 0) {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      setPreviewUrl(null);
      return;
    }

    const clampedIdx = Math.max(0, Math.min(frames.length - 1, previewIdx));
    let cancelled = false;
    globalTimelapseManager.loadFrameBlob(documentId, frames[clampedIdx]).then((blob) => {
      if (cancelled || !blob) return;
      const nextUrl = URL.createObjectURL(blob);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = nextUrl;
      setPreviewUrl(nextUrl);
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, documentId, previewIdx, stats.frameCount]);

  // Cleanup preview object URL on unmount
  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  // Playback preview timer
  useEffect(() => {
    if (!isPlayingPreview || stats.frameCount <= 1) return;
    const timer = window.setInterval(() => {
      setPreviewIdx((prev) => (prev + 1) % stats.frameCount);
    }, 100);
    return () => window.clearInterval(timer);
  }, [isPlayingPreview, stats.frameCount]);

  // Escape key closes modal when not exporting
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isExporting) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, isExporting, onClose]);

  if (!isOpen) return null;

  const handleToggleRecording = () => {
    if (!documentId) return;
    const next = globalTimelapseManager.toggleRecording(documentId);
    documentStoreActions.markDocumentDirty(documentId, true);
    if (next) {
      onCaptureNow?.();
      showToast?.('Time-lapse recording enabled');
    } else {
      showToast?.('Time-lapse recording paused');
    }
  };

  const handleClear = async () => {
    if (!documentId) return;
    setIsPlayingPreview(false);
    await globalTimelapseManager.clearSession(documentId);
    documentStoreActions.markDocumentDirty(documentId, true);
    setPreviewIdx(0);
    showToast?.('Time-lapse frames cleared');
  };

  const handleExport = async () => {
    if (!documentId) return;
    setIsExporting(true);
    setExportProgress(0);
    setErrorMsg(null);
    setIsPlayingPreview(false);
    try {
      const result = await globalTimelapseManager.exportVideo(
        documentId,
        {
          duration,
          aspectRatio,
          resolution,
          fps: 30,
          backgroundColor,
          preferFfmpeg,
        },
        (p) => setExportProgress(p)
      );
      const safeName =
        (documentName || 'timelapse').replace(/[^a-zA-Z0-9_\- ]/g, '_').trim() || 'timelapse';
      downloadFile(
        result.blob,
        `${safeName}_timelapse_${duration}${result.extension}`,
        result.mimeType
      );
      showToast?.(`Exported ${result.durationSec.toFixed(1)}s time-lapse (${result.extension})`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Time-lapse export failed');
    } finally {
      setIsExporting(false);
    }
  };

  const memMb = (stats.memoryBytes / (1024 * 1024)).toFixed(2);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="timelapse-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ui-overlay p-4 select-none"
      onClick={() => {
        if (!isExporting) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-[540px] max-w-[95vw] bg-ui-panel border border-ui-default rounded-ui-lg shadow-ui-popover overflow-hidden text-xs text-ui-primary"
      >
        {/* Header */}
        <div className="h-10 px-4 bg-ui-header border-b border-ui-subtle flex items-center justify-between">
          <div className="flex items-center gap-2 font-medium text-ui-primary">
            <Film className="w-3.5 h-3.5 text-ui-accent" />
            <span id="timelapse-modal-title">Time-lapse Recording &amp; Export</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            aria-label="Close"
            title="Cancel (Esc)"
            className="w-6 h-6 rounded-ui-sm flex items-center justify-center text-ui-muted hover:text-ui-primary hover:bg-ui-control-hover transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Status & Record Toggle */}
          <div className="flex items-center justify-between bg-ui-header rounded-ui-md px-3 py-2.5 border border-ui-subtle">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 font-medium text-ui-primary">
                <span
                  className={`w-2 h-2 rounded-full ${
                    stats.enabled ? 'bg-ui-danger animate-pulse' : 'bg-ui-disabled'
                  }`}
                />
                <span>{stats.enabled ? 'Recording Keyframes' : 'Recording Paused'}</span>
              </div>
              <div className="text-[10px] text-ui-muted font-ui-mono tabular-nums">
                {stats.frameCount} keyframes · {memMb} MB RAM
                {stats.diskFrames > 0 ? ` · ${stats.diskFrames} offloaded to scratch disk` : ''}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!documentId || isExporting}
                onClick={handleToggleRecording}
                className={`px-2.5 py-1.5 rounded-ui-sm text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40 border ${
                  stats.enabled
                    ? 'bg-ui-danger/20 hover:bg-ui-danger/30 text-ui-danger border-ui-danger/45'
                    : 'bg-ui-control hover:bg-ui-control-hover text-ui-primary border-ui-default'
                }`}
              >
                {stats.enabled ? (
                  <>
                    <Square className="w-3 h-3 fill-current" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Circle className="w-3 h-3 text-ui-danger fill-ui-danger" />
                    <span>Record</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={!documentId || stats.frameCount === 0 || isExporting}
                onClick={handleClear}
                title="Clear recorded keyframes"
                className="p-1.5 rounded-ui-sm bg-ui-control hover:bg-ui-danger/15 border border-ui-subtle hover:border-ui-danger/40 text-ui-muted hover:text-ui-danger transition-colors cursor-pointer disabled:opacity-35"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Preview Player */}
          <div className="bg-ui-header rounded-ui-md border border-ui-subtle p-2 space-y-2">
            <div className="h-44 flex items-center justify-center overflow-hidden rounded-ui-sm bg-ui-void border border-ui-subtle">
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Time-lapse keyframe preview"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="text-[11px] text-ui-muted text-center px-4">
                  Enable Record and draw strokes to capture time-lapse keyframes automatically.
                </div>
              )}
            </div>

            {stats.frameCount > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPlayingPreview((p) => !p)}
                  className="p-1 rounded-ui-sm bg-ui-control hover:bg-ui-control-hover border border-ui-default text-ui-primary cursor-pointer transition-colors"
                >
                  {isPlayingPreview ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, stats.frameCount - 1)}
                  value={Math.min(previewIdx, Math.max(0, stats.frameCount - 1))}
                  onChange={(e) => setPreviewIdx(Number(e.target.value))}
                  className="flex-1"
                />
                <span className="text-[10px] font-ui-mono tabular-nums text-ui-muted w-14 text-right">
                  {Math.min(previewIdx + 1, stats.frameCount)} / {stats.frameCount}
                </span>
              </div>
            )}
          </div>

          {/* Export Settings Grid */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-ui-muted block">Length</label>
              <div className="grid grid-cols-4 gap-1 bg-ui-input border border-ui-subtle p-0.5 rounded-ui-sm">
                {(['15s', '30s', '60s', 'full'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDuration(d)}
                    className={`py-1 rounded-ui-xs font-ui-mono tabular-nums text-[10px] uppercase cursor-pointer transition-colors ${
                      duration === d
                        ? 'bg-ui-control-active text-ui-primary font-semibold'
                        : 'text-ui-muted hover:text-ui-primary'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-ui-muted block">Aspect Ratio</label>
              <div className="grid grid-cols-4 gap-1 bg-ui-input border border-ui-subtle p-0.5 rounded-ui-sm">
                {(['original', '16:9', '9:16', '1:1'] as const).map((ar) => (
                  <button
                    key={ar}
                    type="button"
                    onClick={() => setAspectRatio(ar)}
                    className={`py-1 rounded-ui-xs font-ui-mono tabular-nums text-[10px] cursor-pointer transition-colors ${
                      aspectRatio === ar
                        ? 'bg-ui-control-active text-ui-primary font-semibold'
                        : 'text-ui-muted hover:text-ui-primary'
                    }`}
                  >
                    {ar === 'original' ? 'Orig' : ar}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-ui-muted block">Resolution</label>
              <div className="grid grid-cols-2 gap-1 bg-ui-input border border-ui-subtle p-0.5 rounded-ui-sm">
                {(['720p', '1080p'] as const).map((res) => (
                  <button
                    key={res}
                    type="button"
                    onClick={() => setResolution(res)}
                    className={`py-1 rounded-ui-xs font-ui-mono tabular-nums text-[10px] cursor-pointer transition-colors ${
                      resolution === res
                        ? 'bg-ui-control-active text-ui-primary font-semibold'
                        : 'text-ui-muted hover:text-ui-primary'
                    }`}
                  >
                    {res}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-ui-muted block">Letterbox Background</label>
              <div className="grid grid-cols-2 gap-1 bg-ui-input border border-ui-subtle p-0.5 rounded-ui-sm">
                <button
                  type="button"
                  onClick={() => setBackgroundColor('#ffffff')}
                  className={`py-1 rounded-ui-xs text-[10px] cursor-pointer transition-colors ${
                    backgroundColor === '#ffffff'
                      ? 'bg-ui-control-active text-ui-primary font-semibold'
                      : 'text-ui-muted hover:text-ui-primary'
                  }`}
                >
                  White
                </button>
                <button
                  type="button"
                  onClick={() => setBackgroundColor('#141414')}
                  className={`py-1 rounded-ui-xs text-[10px] cursor-pointer transition-colors ${
                    backgroundColor === '#141414'
                      ? 'bg-ui-control-active text-ui-primary font-semibold'
                      : 'text-ui-muted hover:text-ui-primary'
                  }`}
                >
                  Dark
                </button>
              </div>
            </div>
          </div>

          {ffmpegAvailable && (
            <label className="flex items-center justify-between bg-ui-header border border-ui-subtle px-3 py-2 rounded-ui-sm text-[11px] text-ui-primary cursor-pointer">
              <span>Use native FFmpeg encoder (.mp4)</span>
              <input
                type="checkbox"
                checked={preferFfmpeg}
                onChange={(e) => setPreferFfmpeg(e.target.checked)}
              />
            </label>
          )}

          {isExporting && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-ui-muted">
                <span>Rendering video frames...</span>
                <span className="font-ui-mono tabular-nums">{Math.round(exportProgress * 100)}%</span>
              </div>
              <div className="w-full h-1.5 bg-ui-input border border-ui-subtle rounded-full overflow-hidden">
                <div
                  className="h-full bg-ui-accent transition-all duration-100"
                  style={{ width: `${Math.round(exportProgress * 100)}%` }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="text-[11px] text-ui-danger bg-ui-danger/15 border border-ui-danger/40 rounded-ui-sm px-3 py-2">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-ui-header border-t border-ui-subtle flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="px-3.5 py-1.5 rounded-ui-sm bg-ui-control hover:bg-ui-control-hover border border-ui-default text-ui-primary font-medium transition-colors cursor-pointer disabled:opacity-40"
          >
            Close
          </button>
          <button
            type="button"
            disabled={!documentId || stats.frameCount === 0 || isExporting}
            onClick={handleExport}
            className="px-4 py-1.5 rounded-ui-sm bg-ui-accent text-ui-accent-contrast hover:opacity-90 font-medium flex items-center gap-1.5 transition-opacity cursor-pointer disabled:opacity-40"
          >
            {isExporting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Exporting...</span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                <span>Export Video</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
