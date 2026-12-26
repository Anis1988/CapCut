import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Copy,
  Crop,
  Eraser,
  FoldVertical,
  Magnet,
  MousePointerClick,
  Play,
  RotateCcw,
  Scissors,
  Trash2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ManualSegment,
  ProjectMetadata,
  RemovalRegion,
  SilenceGap,
  SplitPart,
  StudioEffectItem,
  SubtitleCue,
  TimeRange,
} from '../types/editor';
import { ClipClipboard } from '../utils/clipSequence';
import { formatTime } from '../utils/time';
import { WaveformTrack } from './WaveformTrack';

interface TimelineProps {
  project: ProjectMetadata;
  currentTime: number;
  manualSegments: ManualSegment[];
  selectedSegmentId: string | null;
  selectedRange: TimeRange | null;
  clipboard: ClipClipboard | null;
  naturalSnap: boolean;
  rippleView: boolean;
  cutRanges: TimeRange[];
  silences: SilenceGap[];
  subtitles: SubtitleCue[];
  studioEffects: StudioEffectItem[];
  removalRegions: RemovalRegion[];
  splitParts: SplitPart[];
  onSeek: (time: number) => void;
  onSelectSegment: (id: string | null) => void;
  onChangeSelectedRange: (range: TimeRange | null) => void;
  onToggleNaturalSnap: () => void;
  onToggleRippleView: () => void;
  onSplitAtPlayhead: () => void;
  onSplitAtTime: (time: number) => void;
  onDeleteRange: (range: TimeRange) => void;
  onKeepOnlyRange: (range: TimeRange) => void;
  onTestCutRange: (range: TimeRange) => void;
  onCutRange: (range: TimeRange) => void;
  onCopyRange: (range: TimeRange) => void;
  onPasteAtTime: (time: number) => void;
  onToggleDeleteSegment: (id: string) => void;
  onUpdateSilenceRange: (id: string, cutStart: number, cutEnd: number) => void;
  onToggleSilenceDelete: (id: string) => void;
  onUpdateStudioEffect: (id: string, patch: Partial<StudioEffectItem>) => void;
  onUpdateRemovalRegion: (id: string, patch: Partial<RemovalRegion>) => void;
  onRestoreAllCuts: () => void;
}

type DragAction =
  | { kind: 'scrub' }
  | { kind: 'select'; anchor: number; moved: boolean }
  | { kind: 'resize-left'; fixedEnd: number }
  | { kind: 'resize-right'; fixedStart: number }
  | { kind: 'fx-start'; fxId: string; fixedEnd: number }
  | { kind: 'fx-end'; fxId: string; fixedStart: number }
  | { kind: 'erase-start'; regId: string; fixedEnd: number }
  | { kind: 'erase-end'; regId: string; fixedStart: number };

interface ContextMenuState {
  x: number;
  y: number;
  time: number;
  segment: ManualSegment | null;
  inSelectedRange: boolean;
}

export const Timeline: React.FC<TimelineProps> = ({
  project,
  currentTime,
  manualSegments,
  selectedSegmentId,
  selectedRange,
  clipboard,
  naturalSnap,
  rippleView,
  cutRanges,
  silences,
  subtitles,
  studioEffects,
  removalRegions,
  splitParts,
  onSeek,
  onSelectSegment,
  onChangeSelectedRange,
  onToggleNaturalSnap,
  onToggleRippleView,
  onSplitAtPlayhead,
  onSplitAtTime,
  onDeleteRange,
  onKeepOnlyRange,
  onTestCutRange,
  onCutRange,
  onCopyRange,
  onPasteAtTime,
  onToggleDeleteSegment,
  onUpdateSilenceRange,
  onToggleSilenceDelete,
  onUpdateStudioEffect,
  onUpdateRemovalRegion,
  onRestoreAllCuts,
}) => {
  const [zoom, setZoom] = useState(1);
  const [rangeToolActive, setRangeToolActive] = useState(false);
  const [shiftAnchor, setShiftAnchor] = useState<number | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const trackScrollRef = useRef<HTMLDivElement>(null);
  const trackInnerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragAction | null>(null);

  const duration = Math.max(0.1, project.duration);

  const toDisplayTime = useMemo(() => {
    if (!rippleView || cutRanges.length === 0) {
      return (t: number) => t;
    }
    const sorted = [...cutRanges].sort((a, b) => a.start - b.start);
    return (t: number) => {
      let removed = 0;
      for (const r of sorted) {
        if (t >= r.end) removed += r.end - r.start;
        else if (t > r.start) removed += t - r.start;
        else break;
      }
      return Math.max(0, t - removed);
    };
  }, [rippleView, cutRanges]);

  const displayDuration = useMemo(() => {
    if (!rippleView || cutRanges.length === 0) return duration;
    return Math.max(0.1, toDisplayTime(duration));
  }, [rippleView, cutRanges, duration, toDisplayTime]);

  const fromDisplayTime = (dt: number): number => {
    if (!rippleView || cutRanges.length === 0) return dt;
    const sorted = [...cutRanges].sort((a, b) => a.start - b.start);
    let orig = dt;
    for (const r of sorted) {
      const len = r.end - r.start;
      if (orig >= r.start) orig += len;
      else break;
    }
    return Math.max(0, Math.min(duration, orig));
  };

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (selectedRange) setShiftAnchor(null);
  }, [selectedRange]);

  const timeFromClientX = (clientX: number): number => {
    const el = trackInnerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const dt = ratio * displayDuration;
    return Number(fromDisplayTime(dt).toFixed(3));
  };

  useEffect(() => {
    const handleWindowMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const t = timeFromClientX(e.clientX);

      if (drag.kind === 'scrub') {
        onSeek(t);
      } else if (drag.kind === 'select') {
        if (Math.abs(t - drag.anchor) >= 0.08) {
          drag.moved = true;
          onChangeSelectedRange({ start: Math.min(drag.anchor, t), end: Math.max(drag.anchor, t) });
          onSeek(t);
        }
      } else if (drag.kind === 'resize-left') {
        const nextStart = Math.max(0, Math.min(drag.fixedEnd - 0.1, t));
        onChangeSelectedRange({ start: nextStart, end: drag.fixedEnd });
        onSeek(nextStart);
      } else if (drag.kind === 'resize-right') {
        const nextEnd = Math.min(duration, Math.max(drag.fixedStart + 0.1, t));
        onChangeSelectedRange({ start: drag.fixedStart, end: nextEnd });
        onSeek(nextEnd);
      } else if (drag.kind === 'fx-start') {
        const nextStart = Math.max(0, Math.min(drag.fixedEnd - 0.2, t));
        onUpdateStudioEffect(drag.fxId, { start: nextStart });
      } else if (drag.kind === 'fx-end') {
        const nextEnd = Math.min(duration, Math.max(drag.fixedStart + 0.2, t));
        onUpdateStudioEffect(drag.fxId, { end: nextEnd });
      } else if (drag.kind === 'erase-start') {
        const nextStart = Math.max(0, Math.min(drag.fixedEnd - 0.2, t));
        onUpdateRemovalRegion(drag.regId, { start: nextStart });
      } else if (drag.kind === 'erase-end') {
        const nextEnd = Math.min(duration, Math.max(drag.fixedStart + 0.2, t));
        onUpdateRemovalRegion(drag.regId, { end: nextEnd });
      }
    };

    const handleWindowUp = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;

      if (drag.kind === 'select' && !drag.moved) {
        const t = timeFromClientX(e.clientX);
        if (shiftAnchor === null) {
          setShiftAnchor(t);
          onChangeSelectedRange(null);
          onSeek(t);
        } else {
          const start = Math.min(shiftAnchor, t);
          const end = Math.max(shiftAnchor, t);
          setShiftAnchor(null);
          if (end - start >= 0.08) onChangeSelectedRange({ start, end });
          onSeek(t);
        }
      }

      dragRef.current = null;
    };

    window.addEventListener('mousemove', handleWindowMove);
    window.addEventListener('mouseup', handleWindowUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMove);
      window.removeEventListener('mouseup', handleWindowUp);
    };
  }, [
    duration,
    displayDuration,
    onSeek,
    onChangeSelectedRange,
    onUpdateStudioEffect,
    onUpdateRemovalRegion,
    shiftAnchor,
  ]);

  const handleTrackMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setContextMenu(null);
    const t = timeFromClientX(e.clientX);

    if (e.shiftKey || rangeToolActive) {
      e.preventDefault();
      onSelectSegment(null);
      dragRef.current = { kind: 'select', anchor: t, moved: false };
      return;
    }

    setShiftAnchor(null);
    dragRef.current = { kind: 'scrub' };
    onSeek(t);
  };

  const handleVideoTrackContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const t = timeFromClientX(e.clientX);
    const seg = manualSegments.find((s) => t >= s.start && t <= s.end) || null;
    const inSelectedRange = Boolean(
      selectedRange && t >= selectedRange.start - 0.05 && t <= selectedRange.end + 0.05,
    );
    if (seg && !inSelectedRange) onSelectSegment(seg.id);

    const x = Math.min(e.clientX, window.innerWidth - 236);
    const y = Math.min(e.clientY, window.innerHeight - 280);
    setContextMenu({ x, y, time: t, segment: seg, inSelectedRange });
  };

  const handleMarkIn = () => {
    const t = Number(currentTime.toFixed(3));
    if (selectedRange && t < selectedRange.end - 0.1) {
      onChangeSelectedRange({ start: t, end: selectedRange.end });
    } else if (shiftAnchor !== null && Math.abs(t - shiftAnchor) >= 0.1) {
      onChangeSelectedRange({ start: Math.min(shiftAnchor, t), end: Math.max(shiftAnchor, t) });
      setShiftAnchor(null);
    } else {
      setShiftAnchor(t);
      onChangeSelectedRange(null);
    }
  };

  const handleMarkOut = () => {
    const t = Number(currentTime.toFixed(3));
    if (selectedRange && t > selectedRange.start + 0.1) {
      onChangeSelectedRange({ start: selectedRange.start, end: t });
    } else if (shiftAnchor !== null && Math.abs(t - shiftAnchor) >= 0.1) {
      onChangeSelectedRange({ start: Math.min(shiftAnchor, t), end: Math.max(shiftAnchor, t) });
      setShiftAnchor(null);
    } else if (t > 0.15) {
      onChangeSelectedRange({ start: Math.max(0, Number((t - 2).toFixed(3))), end: t });
    }
  };

  const ticks = useMemo(() => {
    const approxCount = Math.max(6, Math.round(10 * zoom));
    const step = Math.max(1, Math.round(displayDuration / approxCount));
    const list: number[] = [];
    for (let t = 0; t <= displayDuration; t += step) list.push(t);
    return list;
  }, [displayDuration, zoom]);

  const playheadPct = Math.min(100, Math.max(0, (toDisplayTime(currentTime) / displayDuration) * 100));
  const selectedSeg = manualSegments.find((s) => s.id === selectedSegmentId);
  const hasOverlayTracks = studioEffects.length > 0 || removalRegions.length > 0;

  const selectionCenterPct = selectedRange
    ? Math.max(
        18,
        Math.min(
          82,
          (((toDisplayTime(selectedRange.start) + toDisplayTime(selectedRange.end)) / 2) /
            displayDuration) *
            100,
        ),
      )
    : 50;

  return (
    <section
      className={`${
        hasOverlayTracks ? 'h-72' : 'h-60'
      } shrink-0 border-t border-studio-border bg-studio-panel flex flex-col select-none relative`}
    >
      {/* Timeline Toolbar */}
      <div className="h-10 shrink-0 border-b border-studio-border px-3 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => {
              setRangeToolActive((v) => !v);
              setShiftAnchor(null);
            }}
            title="Select an A–B range to cut, copy, or delete (or hold Shift + Click/Drag anytime)"
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition ${
              rangeToolActive
                ? 'bg-amber-400 text-zinc-950 border-amber-300 shadow-sm'
                : 'bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border-studio-border'
            }`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
            {rangeToolActive ? 'Select Range: ON' : 'Select A–B'}
          </button>

          <div className="flex items-center bg-studio-bg rounded-md border border-studio-border p-0.5">
            <button
              onClick={handleMarkIn}
              title="Mark start at playhead (I)"
              className="px-2 py-0.5 rounded text-[11px] font-medium text-zinc-300 hover:bg-studio-elevated hover:text-white transition"
            >
              In (I)
            </button>
            <div className="w-px h-3.5 bg-studio-border" />
            <button
              onClick={handleMarkOut}
              title="Mark end at playhead (O)"
              className="px-2 py-0.5 rounded text-[11px] font-medium text-zinc-300 hover:bg-studio-elevated hover:text-white transition"
            >
              Out (O)
            </button>
          </div>

          <button
            onClick={onSplitAtPlayhead}
            title="Split clip at playhead (S)"
            className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border transition"
          >
            <Scissors className="w-3.5 h-3.5 text-cyan-400" />
            Split
          </button>

          <button
            onClick={onToggleNaturalSnap}
            title="Auto-snap manual cut edges to nearby silence or word boundaries"
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition ${
              naturalSnap
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-studio-elevated text-zinc-400 border-studio-border'
            }`}
          >
            <Magnet className="w-3 h-3" />
            Snap
          </button>

          <button
            onClick={onToggleRippleView}
            title="Collapse deleted cuts visually so scrubbing matches exported pacing"
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition ${
              rippleView
                ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/50'
                : 'bg-studio-elevated text-zinc-400 border-studio-border'
            }`}
          >
            <FoldVertical className="w-3 h-3" />
            Ripple
          </button>

          {/* A-B Selection Actions: Cut (Move), Copy, Delete, Test */}
          {selectedRange && (
            <div className="flex items-center gap-1 ml-1 pl-2 border-l border-studio-border">
              <span className="text-[11px] font-mono text-amber-300">
                {formatTime(selectedRange.start, true)}–{formatTime(selectedRange.end, true)}
              </span>
              <button
                onClick={() => onCutRange(selectedRange)}
                title="Cut A–B segment to move it elsewhere with zero quality loss (Cmd+X)"
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-purple-500/25 hover:bg-purple-500/40 text-purple-200 border border-purple-400/60 transition"
              >
                <Scissors className="w-3 h-3" />
                Cut
              </button>
              <button
                onClick={() => onCopyRange(selectedRange)}
                title="Copy A–B segment to duplicate it elsewhere with zero quality loss (Cmd+C)"
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-teal-500/25 hover:bg-teal-500/40 text-teal-200 border border-teal-400/60 transition"
              >
                <Copy className="w-3 h-3" />
                Copy
              </button>
              <button
                onClick={() => onDeleteRange(selectedRange)}
                title="Delete selected scene (Delete / Backspace)"
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-rose-500 hover:bg-rose-400 text-white transition"
              >
                <Trash2 className="w-3 h-3" />
                Delete
              </button>
              <button
                onClick={() => onTestCutRange(selectedRange)}
                title="Preview cut transition before deleting"
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-studio-elevated hover:bg-zinc-700 text-cyan-300 border border-cyan-500/35 transition"
              >
                <Play className="w-3 h-3 fill-current" />
                Test
              </button>
              <button
                onClick={() => onChangeSelectedRange(null)}
                title="Clear selection (Esc)"
                className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-studio-elevated"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Quick Paste Button when Clipboard has a Cut or Copied segment */}
          {!selectedRange && clipboard && (
            <button
              onClick={() => onPasteAtTime(currentTime)}
              title={`Paste ${clipboard.mode === 'cut' ? 'cut' : 'copied'} segment (${formatTime(clipboard.start, true)}–${formatTime(clipboard.end, true)}) at ${formatTime(currentTime, true)} (Cmd+V)`}
              className="flex items-center gap-1 ml-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-teal-400 hover:bg-teal-300 text-zinc-950 transition shadow-sm"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              Paste at {formatTime(currentTime)}
            </button>
          )}

          {!selectedRange && shiftAnchor !== null && (
            <div className="flex items-center gap-1.5 ml-1 pl-2 border-l border-studio-border text-[11px] text-amber-300">
              <span>
                Start <strong className="font-mono">{formatTime(shiftAnchor, true)}</strong> — Shift+Click end (or press O)
              </span>
              <button
                onClick={() => setShiftAnchor(null)}
                className="p-0.5 rounded hover:bg-studio-elevated text-zinc-400 hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {!selectedRange && shiftAnchor === null && selectedSeg && (
            <button
              onClick={() => onToggleDeleteSegment(selectedSeg.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition ${
                selectedSeg.deleted
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
              }`}
            >
              {selectedSeg.deleted ? <RotateCcw className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
              {selectedSeg.deleted ? 'Restore Segment' : 'Delete Segment'}
            </button>
          )}

          {cutRanges.length > 0 && !selectedRange && shiftAnchor === null && !selectedSeg && !clipboard && (
            <button
              onClick={onRestoreAllCuts}
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-zinc-400 hover:text-zinc-200 hover:bg-studio-elevated transition"
            >
              <RotateCcw className="w-3 h-3" />
              Restore All ({cutRanges.length})
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ZoomOut className="w-3.5 h-3.5 text-zinc-400" />
          <input
            type="range"
            min={1}
            max={6}
            step={0.5}
            value={zoom}
            onChange={(e) => setZoom(parseFloat(e.target.value))}
            className="w-24 h-1"
          />
          <ZoomIn className="w-3.5 h-3.5 text-zinc-400" />
          <span className="text-[11px] font-mono text-zinc-400 w-8 text-right">{zoom.toFixed(1)}x</span>
        </div>
      </div>

      {/* Tracks Area */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="w-24 shrink-0 border-r border-studio-border bg-studio-panel flex flex-col text-[11px] font-medium text-zinc-400">
          <div className="h-7 border-b border-studio-border px-3 flex items-center text-zinc-500">Time</div>
          <div className="h-16 border-b border-studio-border px-3 flex items-center">Video</div>
          <div className="h-14 border-b border-studio-border px-3 flex items-center">Waveform</div>
          <div className="h-10 border-b border-studio-border px-3 flex items-center">Subtitles</div>
          {hasOverlayTracks && (
            <div className="flex-1 px-3 flex items-center text-fuchsia-300">FX / Erase</div>
          )}
        </div>

        <div ref={trackScrollRef} className="flex-1 overflow-x-auto overflow-y-hidden relative bg-studio-bg">
          <div
            ref={trackInnerRef}
            style={{ width: `${zoom * 100}%`, minWidth: '100%' }}
            className={`relative h-full flex flex-col ${rangeToolActive ? 'cursor-crosshair' : ''}`}
            onMouseDown={handleTrackMouseDown}
          >
            {/* Time Ruler */}
            <div className="h-7 border-b border-studio-border relative bg-studio-panel/60 cursor-ew-resize">
              {ticks.map((t) => (
                <div
                  key={t}
                  style={{ left: `${(t / displayDuration) * 100}%` }}
                  className="absolute top-0 bottom-0 flex flex-col justify-between pointer-events-none"
                >
                  <span className="text-[10px] font-mono text-zinc-500 pl-1 pt-0.5">{formatTime(t)}</span>
                  <div className="w-px h-2 bg-zinc-700" />
                </div>
              ))}

              {/* Floating A–B Action Pill */}
              {selectedRange && (
                <div
                  style={{ left: `${selectionCenterPct}%` }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="absolute top-0.5 -translate-x-1/2 z-40 flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-zinc-900/95 border border-amber-400/70 shadow-lg text-[10px] whitespace-nowrap"
                >
                  <button
                    onClick={() => onCutRange(selectedRange)}
                    title="Cut to move (Cmd+X)"
                    className="px-2 py-0.5 rounded-full bg-purple-500 hover:bg-purple-400 text-white font-semibold flex items-center gap-0.5"
                  >
                    <Scissors className="w-2.5 h-2.5" /> Cut
                  </button>
                  <button
                    onClick={() => onCopyRange(selectedRange)}
                    title="Copy to duplicate (Cmd+C)"
                    className="px-2 py-0.5 rounded-full bg-teal-500 hover:bg-teal-400 text-zinc-950 font-semibold flex items-center gap-0.5"
                  >
                    <Copy className="w-2.5 h-2.5" /> Copy
                  </button>
                  <button
                    onClick={() => onDeleteRange(selectedRange)}
                    className="px-2 py-0.5 rounded-full bg-rose-500 hover:bg-rose-400 text-white font-semibold flex items-center gap-0.5"
                  >
                    <Trash2 className="w-2.5 h-2.5" /> Delete
                  </button>
                  <button
                    onClick={() => onTestCutRange(selectedRange)}
                    className="px-1.5 py-0.5 rounded-full bg-studio-elevated hover:bg-zinc-700 text-cyan-300 flex items-center gap-0.5"
                  >
                    <Play className="w-2.5 h-2.5 fill-current" /> Test
                  </button>
                  <button
                    onClick={() => onKeepOnlyRange(selectedRange)}
                    className="px-1.5 py-0.5 rounded-full bg-studio-elevated hover:bg-zinc-700 text-zinc-200 flex items-center gap-0.5"
                  >
                    <Crop className="w-2.5 h-2.5" /> Keep
                  </button>
                  <button
                    onClick={() => onChangeSelectedRange(null)}
                    className="p-0.5 text-zinc-400 hover:text-white"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Video Filmstrip Track */}
            <div
              className="h-16 border-b border-studio-border relative p-1.5"
              onContextMenu={handleVideoTrackContextMenu}
            >
              <div className="relative w-full h-full rounded-lg overflow-hidden border border-zinc-700/80 bg-zinc-900">
                <div className="absolute inset-0 flex opacity-70 pointer-events-none">
                  {project.thumbnails.map((src, idx) => (
                    <img
                      key={idx}
                      src={src}
                      alt=""
                      className="h-full flex-1 object-cover border-r border-zinc-950/60"
                      draggable={false}
                    />
                  ))}
                </div>

                {manualSegments.map((seg) => {
                  const sDisp = toDisplayTime(seg.start);
                  const eDisp = toDisplayTime(seg.end);
                  if (rippleView && seg.deleted) return null;
                  const left = (sDisp / displayDuration) * 100;
                  const width = Math.max(0.2, ((eDisp - sDisp) / displayDuration) * 100);
                  const isSelected = seg.id === selectedSegmentId;
                  return (
                    <div
                      key={seg.id}
                      onClick={(e) => {
                        if (e.shiftKey || rangeToolActive) return;
                        e.stopPropagation();
                        onSelectSegment(seg.id);
                      }}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      className={`absolute top-0 bottom-0 border-r border-cyan-400/50 transition cursor-pointer ${
                        seg.deleted ? 'cut-stripes' : ''
                      } ${isSelected ? 'ring-2 ring-inset ring-cyan-400 bg-cyan-400/10' : ''}`}
                    />
                  );
                })}

                {!rippleView &&
                  cutRanges.map((cut, idx) => {
                    const left = (cut.start / duration) * 100;
                    const width = Math.max(0.25, ((cut.end - cut.start) / duration) * 100);
                    return (
                      <div
                        key={idx}
                        style={{ left: `${left}%`, width: `${width}%` }}
                        className="absolute top-0 bottom-0 cut-stripes border-x border-rose-500/80 pointer-events-none"
                      />
                    );
                  })}

                {shiftAnchor !== null && !selectedRange && (
                  <div
                    style={{ left: `${(toDisplayTime(shiftAnchor) / displayDuration) * 100}%` }}
                    className="absolute top-0 bottom-0 w-0.5 bg-amber-400 z-20 pointer-events-none"
                  >
                    <span className="absolute top-0.5 left-1 px-1 rounded bg-amber-400 text-zinc-950 text-[9px] font-bold whitespace-nowrap">
                      IN {formatTime(shiftAnchor, true)}
                    </span>
                  </div>
                )}

                {selectedRange && (
                  <div
                    style={{
                      left: `${(toDisplayTime(selectedRange.start) / displayDuration) * 100}%`,
                      width: `${Math.max(
                        0.4,
                        ((toDisplayTime(selectedRange.end) - toDisplayTime(selectedRange.start)) /
                          displayDuration) *
                          100,
                      )}%`,
                    }}
                    onContextMenu={handleVideoTrackContextMenu}
                    className="absolute top-0 bottom-0 bg-amber-400/25 border-y-2 border-amber-400 z-20"
                  >
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        dragRef.current = { kind: 'resize-left', fixedEnd: selectedRange.end };
                      }}
                      className="absolute left-0 top-0 bottom-0 w-2.5 -ml-1 bg-amber-400 hover:bg-amber-300 cursor-ew-resize"
                    />
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        dragRef.current = { kind: 'resize-right', fixedStart: selectedRange.start };
                      }}
                      className="absolute right-0 top-0 bottom-0 w-2.5 -mr-1 bg-amber-400 hover:bg-amber-300 cursor-ew-resize"
                    />
                  </div>
                )}

                {splitParts.map((part, idx) =>
                  idx > 0 ? (
                    <div
                      key={part.id}
                      style={{ left: `${(toDisplayTime(part.start) / displayDuration) * 100}%` }}
                      className="absolute top-0 bottom-0 w-0.5 bg-amber-400 z-10 pointer-events-none"
                    >
                      <span className="absolute top-0.5 left-1 px-1 rounded bg-amber-400 text-zinc-950 text-[9px] font-bold whitespace-nowrap">
                        P{part.index}
                      </span>
                    </div>
                  ) : null,
                )}
              </div>
            </div>

            {/* Waveform Track */}
            <div className="h-14 border-b border-studio-border relative px-1.5 py-1">
              <WaveformTrack
                peaks={project.waveform}
                duration={duration}
                currentTime={currentTime}
                silences={silences}
                onSeek={onSeek}
                onUpdateSilenceRange={onUpdateSilenceRange}
                onToggleSilence={onToggleSilenceDelete}
              />
            </div>

            {/* Subtitles Track */}
            <div className="h-10 border-b border-studio-border relative px-1.5 py-1">
              <div className="relative w-full h-full rounded-md bg-zinc-950/60 border border-zinc-800/70 overflow-hidden">
                {subtitles.map((cue) => {
                  const sDisp = toDisplayTime(cue.start);
                  const eDisp = toDisplayTime(cue.end);
                  const left = (sDisp / displayDuration) * 100;
                  const width = Math.max(0.6, ((eDisp - sDisp) / displayDuration) * 100);
                  return (
                    <div
                      key={cue.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSeek(cue.start);
                      }}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      title={cue.text}
                      className="absolute top-0.5 bottom-0.5 rounded bg-indigo-500/30 border border-indigo-400/60 px-1 flex items-center overflow-hidden hover:bg-indigo-500/45 cursor-pointer"
                    >
                      <span className="text-[9px] text-indigo-100 truncate">{cue.text}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* FX & Object Erase Range Bars Track */}
            {hasOverlayTracks && (
              <div className="flex-1 relative px-1.5 py-1">
                <div className="relative w-full h-full rounded-md bg-zinc-950/70 border border-zinc-800/80 overflow-hidden">
                  {studioEffects.map((fx) => {
                    const endT = fx.end > fx.start ? fx.end : duration;
                    const left = (toDisplayTime(fx.start) / displayDuration) * 100;
                    const width = Math.max(
                      1.2,
                      ((toDisplayTime(endT) - toDisplayTime(fx.start)) / displayDuration) * 100,
                    );
                    return (
                      <div
                        key={fx.id}
                        style={{ left: `${left}%`, width: `${width}%` }}
                        onMouseDown={(e) => e.stopPropagation()}
                        className={`absolute top-0.5 h-[44%] rounded bg-fuchsia-500/30 border border-fuchsia-400/70 px-1 flex items-center gap-1 ${
                          fx.enabled ? 'opacity-100' : 'opacity-40'
                        }`}
                      >
                        <div
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            dragRef.current = { kind: 'fx-start', fxId: fx.id, fixedEnd: endT };
                          }}
                          className="w-1.5 h-full -ml-1 bg-fuchsia-300 cursor-ew-resize rounded-l"
                        />
                        <Wand2 className="w-2.5 h-2.5 text-fuchsia-200 shrink-0" />
                        <span className="text-[9px] text-fuchsia-100 truncate">{fx.label}</span>
                        <div
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            dragRef.current = { kind: 'fx-end', fxId: fx.id, fixedStart: fx.start };
                          }}
                          className="w-1.5 h-full -mr-1 ml-auto bg-fuchsia-300 cursor-ew-resize rounded-r"
                        />
                      </div>
                    );
                  })}

                  {removalRegions.map((reg) => {
                    const endT = reg.end > reg.start ? reg.end : duration;
                    const left = (toDisplayTime(reg.start) / displayDuration) * 100;
                    const width = Math.max(
                      1.2,
                      ((toDisplayTime(endT) - toDisplayTime(reg.start)) / displayDuration) * 100,
                    );
                    return (
                      <div
                        key={reg.id}
                        style={{ left: `${left}%`, width: `${width}%` }}
                        onMouseDown={(e) => e.stopPropagation()}
                        className={`absolute bottom-0.5 h-[44%] rounded bg-rose-500/30 border border-rose-400/70 px-1 flex items-center gap-1 ${
                          reg.enabled ? 'opacity-100' : 'opacity-40'
                        }`}
                      >
                        <div
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            dragRef.current = { kind: 'erase-start', regId: reg.id, fixedEnd: endT };
                          }}
                          className="w-1.5 h-full -ml-1 bg-rose-300 cursor-ew-resize rounded-l"
                        />
                        <Eraser className="w-2.5 h-2.5 text-rose-200 shrink-0" />
                        <span className="text-[9px] text-rose-100 truncate">{reg.label}</span>
                        <div
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            dragRef.current = {
                              kind: 'erase-end',
                              regId: reg.id,
                              fixedStart: reg.start,
                            };
                          }}
                          className="w-1.5 h-full -mr-1 ml-auto bg-rose-300 cursor-ew-resize rounded-r"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Playhead Needle */}
            <div
              style={{ left: `${playheadPct}%` }}
              className="absolute top-0 bottom-0 w-0.5 bg-white z-30 pointer-events-none shadow-[0_0_8px_rgba(255,255,255,0.85)]"
            >
              <div className="w-3 h-3 -ml-[5px] -mt-0.5 bg-white rounded-sm rotate-45 shadow" />
            </div>
          </div>
        </div>
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-56 rounded-xl bg-studio-panel border border-studio-border shadow-2xl py-1.5 text-xs text-zinc-200"
        >
          <div className="px-3 py-1 text-[10px] font-mono text-zinc-500 border-b border-studio-border mb-1">
            At {formatTime(contextMenu.time, true)}
          </div>

          {selectedRange && contextMenu.inSelectedRange ? (
            <>
              <button
                onClick={() => {
                  onCutRange(selectedRange);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-purple-500/20 text-purple-200 flex items-center gap-2 font-medium"
              >
                <Scissors className="w-3.5 h-3.5 text-purple-300" /> Cut Segment (Move)
              </button>
              <button
                onClick={() => {
                  onCopyRange(selectedRange);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-teal-500/20 text-teal-200 flex items-center gap-2 font-medium"
              >
                <Copy className="w-3.5 h-3.5 text-teal-300" /> Copy Segment
              </button>
              <button
                onClick={() => {
                  onDeleteRange(selectedRange);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-rose-500/20 text-rose-300 flex items-center gap-2 font-medium"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete Selected Scene
              </button>
              <button
                onClick={() => {
                  onTestCutRange(selectedRange);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-studio-elevated text-cyan-300 flex items-center gap-2"
              >
                <Play className="w-3.5 h-3.5 fill-current" /> Test Cut Transition
              </button>
              <button
                onClick={() => {
                  onKeepOnlyRange(selectedRange);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-studio-elevated text-zinc-200 flex items-center gap-2"
              >
                <Crop className="w-3.5 h-3.5" /> Keep Only This Scene
              </button>
              <button
                onClick={() => {
                  onChangeSelectedRange(null);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-studio-elevated text-zinc-400 flex items-center gap-2"
              >
                <X className="w-3.5 h-3.5" /> Clear Selection
              </button>
            </>
          ) : (
            <>
              {clipboard && (
                <button
                  onClick={() => {
                    onPasteAtTime(contextMenu.time);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-teal-500/20 text-teal-200 flex items-center gap-2 font-semibold"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 text-teal-300" />
                  Paste {clipboard.mode === 'cut' ? 'Cut' : 'Copied'} Clip Here
                </button>
              )}
              {contextMenu.segment && (
                <button
                  onClick={() => {
                    onToggleDeleteSegment(contextMenu.segment!.id);
                    setContextMenu(null);
                  }}
                  className={`w-full px-3 py-1.5 text-left flex items-center gap-2 font-medium ${
                    contextMenu.segment.deleted
                      ? 'hover:bg-emerald-500/20 text-emerald-300'
                      : 'hover:bg-rose-500/20 text-rose-300'
                  }`}
                >
                  {contextMenu.segment.deleted ? (
                    <RotateCcw className="w-3.5 h-3.5" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  {contextMenu.segment.deleted ? 'Restore This Scene' : 'Delete This Segment'}
                </button>
              )}
              <button
                onClick={() => {
                  onSplitAtTime(contextMenu.time);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-studio-elevated flex items-center gap-2"
              >
                <Scissors className="w-3.5 h-3.5 text-cyan-400" /> Split Clip Here
              </button>
              <button
                onClick={() => {
                  setShiftAnchor(contextMenu.time);
                  onChangeSelectedRange(null);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-studio-elevated flex items-center gap-2"
              >
                <Check className="w-3.5 h-3.5 text-amber-400" /> Mark A–B Start Here
              </button>
              {shiftAnchor !== null && Math.abs(contextMenu.time - shiftAnchor) >= 0.1 && (
                <button
                  onClick={() => {
                    const start = Math.min(shiftAnchor, contextMenu.time);
                    const end = Math.max(shiftAnchor, contextMenu.time);
                    setShiftAnchor(null);
                    onChangeSelectedRange({ start, end });
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-amber-500/20 text-amber-300 flex items-center gap-2"
                >
                  <Check className="w-3.5 h-3.5" /> Mark A–B End Here
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
