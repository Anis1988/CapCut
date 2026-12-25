import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Magnet,
  MousePointerClick,
  Play,
  RotateCcw,
  Scissors,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ManualSegment,
  ProjectMetadata,
  SilenceGap,
  SplitPart,
  SubtitleCue,
  TimeRange,
} from '../types/editor';
import { formatTime } from '../utils/time';
import { WaveformTrack } from './WaveformTrack';

interface TimelineProps {
  project: ProjectMetadata;
  currentTime: number;
  manualSegments: ManualSegment[];
  selectedSegmentId: string | null;
  selectedRange: TimeRange | null;
  naturalSnap: boolean;
  cutRanges: TimeRange[];
  silences: SilenceGap[];
  subtitles: SubtitleCue[];
  splitParts: SplitPart[];
  onSeek: (time: number) => void;
  onSelectSegment: (id: string | null) => void;
  onChangeSelectedRange: (range: TimeRange | null) => void;
  onToggleNaturalSnap: () => void;
  onSplitAtPlayhead: () => void;
  onSplitAtTime: (time: number) => void;
  onDeleteRange: (range: TimeRange) => void;
  onKeepOnlyRange: (range: TimeRange) => void;
  onTestCutRange: (range: TimeRange) => void;
  onToggleDeleteSegment: (id: string) => void;
  onUpdateSilenceRange: (id: string, cutStart: number, cutEnd: number) => void;
  onToggleSilenceDelete: (id: string) => void;
  onRestoreAllCuts: () => void;
}

type DragAction =
  | { kind: 'scrub' }
  | { kind: 'select'; anchor: number; moved: boolean }
  | { kind: 'resize-left'; fixedEnd: number }
  | { kind: 'resize-right'; fixedStart: number };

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
  naturalSnap,
  cutRanges,
  silences,
  subtitles,
  splitParts,
  onSeek,
  onSelectSegment,
  onChangeSelectedRange,
  onToggleNaturalSnap,
  onSplitAtPlayhead,
  onSplitAtTime,
  onDeleteRange,
  onKeepOnlyRange,
  onTestCutRange,
  onToggleDeleteSegment,
  onUpdateSilenceRange,
  onToggleSilenceDelete,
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

  // Close right-click context menu on outside click or Escape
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

  // Clear shiftAnchor if a full selectedRange is cleared externally
  useEffect(() => {
    if (selectedRange) setShiftAnchor(null);
  }, [selectedRange]);

  const timeFromClientX = (clientX: number): number => {
    const el = trackInnerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Number((ratio * duration).toFixed(3));
  };

  // Global mousemove / mouseup listeners so dragging handles or Shift+drag stays smooth outside the track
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
          const start = Math.min(drag.anchor, t);
          const end = Math.max(drag.anchor, t);
          onChangeSelectedRange({ start, end });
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
      }
    };

    const handleWindowUp = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;

      if (drag.kind === 'select' && !drag.moved) {
        // User did a Shift+Click (without dragging): support natural 2-click range selection!
        const t = timeFromClientX(e.clientX);
        if (shiftAnchor === null) {
          setShiftAnchor(t);
          onChangeSelectedRange(null);
          onSeek(t);
        } else {
          const start = Math.min(shiftAnchor, t);
          const end = Math.max(shiftAnchor, t);
          setShiftAnchor(null);
          if (end - start >= 0.08) {
            onChangeSelectedRange({ start, end });
          }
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
  }, [duration, onSeek, onChangeSelectedRange, shiftAnchor]);

  const handleTrackMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return; // Ignore right-click
    setContextMenu(null);
    const t = timeFromClientX(e.clientX);

    if (e.shiftKey || rangeToolActive) {
      e.preventDefault();
      onSelectSegment(null);
      dragRef.current = { kind: 'select', anchor: t, moved: false };
      return;
    }

    // Regular click: scrub playhead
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
    if (seg && !inSelectedRange) {
      onSelectSegment(seg.id);
    }

    // Clamp menu position inside viewport
    const menuW = 210;
    const menuH = 220;
    const x = Math.min(e.clientX, window.innerWidth - menuW - 12);
    const y = Math.min(e.clientY, window.innerHeight - menuH - 12);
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
    const step = Math.max(1, Math.round(duration / approxCount));
    const list: number[] = [];
    for (let t = 0; t <= duration; t += step) {
      list.push(t);
    }
    return list;
  }, [duration, zoom]);

  const playheadPct = Math.min(100, Math.max(0, (currentTime / duration) * 100));
  const selectedSeg = manualSegments.find((s) => s.id === selectedSegmentId);

  const selectionCenterPct = selectedRange
    ? Math.max(12, Math.min(88, (((selectedRange.start + selectedRange.end) / 2) / duration) * 100))
    : 50;

  return (
    <section className="h-64 shrink-0 border-t border-studio-border bg-studio-panel flex flex-col select-none relative">
      {/* Timeline Toolbar */}
      <div className="h-10 shrink-0 border-b border-studio-border px-3 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Range Select Mode Toggle */}
          <button
            onClick={() => {
              setRangeToolActive((v) => !v);
              setShiftAnchor(null);
            }}
            title="Select a scene to delete (or hold Shift + Click/Drag anytime)"
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition ${
              rangeToolActive
                ? 'bg-amber-400 text-zinc-950 border-amber-300 shadow-sm'
                : 'bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border-studio-border'
            }`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
            {rangeToolActive ? 'Select Range: ON' : 'Select Cut'}
          </button>

          {/* Mark In (I) & Mark Out (O) */}
          <div className="flex items-center bg-studio-bg rounded-md border border-studio-border p-0.5">
            <button
              onClick={handleMarkIn}
              title="Mark scene start at playhead (I)"
              className="px-2 py-0.5 rounded text-[11px] font-medium text-zinc-300 hover:bg-studio-elevated hover:text-white transition"
            >
              In (I)
            </button>
            <div className="w-px h-3.5 bg-studio-border" />
            <button
              onClick={handleMarkOut}
              title="Mark scene end at playhead (O)"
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

          {/* Natural Snap Toggle */}
          <button
            onClick={onToggleNaturalSnap}
            title="Auto-snap manual cut edges to nearby silence or word boundaries so words never get chopped mid-syllable"
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition ${
              naturalSnap
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-studio-elevated text-zinc-400 border-studio-border'
            }`}
          >
            <Magnet className="w-3 h-3" />
            Natural Snap
          </button>

          {/* Quick Selection Actions right in Toolbar */}
          {selectedRange && (
            <div className="flex items-center gap-1 ml-1 pl-2 border-l border-studio-border">
              <span className="text-[11px] font-mono text-amber-300">
                {formatTime(selectedRange.start, true)}–{formatTime(selectedRange.end, true)} (
                {(selectedRange.end - selectedRange.start).toFixed(1)}s)
              </span>
              <button
                onClick={() => onDeleteRange(selectedRange)}
                title="Delete selected scene (Delete / Backspace)"
                className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-rose-500 hover:bg-rose-400 text-white transition shadow-sm"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Scene
              </button>
              <button
                onClick={() => onTestCutRange(selectedRange)}
                title="Preview how natural the video looks & sounds without this scene"
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-studio-elevated hover:bg-zinc-700 text-cyan-300 border border-cyan-500/35 transition"
              >
                <Play className="w-3 h-3 fill-current" />
                Test Cut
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

          {!selectedRange && shiftAnchor !== null && (
            <div className="flex items-center gap-1.5 ml-1 pl-2 border-l border-studio-border text-[11px] text-amber-300">
              <span>
                Start marked at <strong className="font-mono">{formatTime(shiftAnchor, true)}</strong> — Shift+Click 2nd point (or press O)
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
              {selectedSeg.deleted ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5" /> Restore Segment
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5" /> Delete Segment
                </>
              )}
            </button>
          )}

          {cutRanges.length > 0 && !selectedRange && shiftAnchor === null && (
            <button
              onClick={onRestoreAllCuts}
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-zinc-400 hover:text-zinc-200 hover:bg-studio-elevated transition"
            >
              <RotateCcw className="w-3 h-3" />
              Restore All ({cutRanges.length})
            </button>
          )}

          {!selectedRange && shiftAnchor === null && !selectedSeg && (
            <span className="hidden 2xl:inline text-[10px] text-zinc-500 ml-1">
              Hold <strong className="text-zinc-300">Shift + Click/Drag</strong> between 2 points to select a scene · Right-click for options
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ZoomOut className="w-3.5 h-3.5 text-zinc-400" />
          <input
            type="range"
            min={1}
            max={10}
            step={0.5}
            value={zoom}
            onChange={(e) => setZoom(parseFloat(e.target.value))}
            className="w-24 h-1.5"
          />
          <ZoomIn className="w-3.5 h-3.5 text-zinc-400" />
          <span className="text-[11px] font-mono text-zinc-400 w-8 text-right">{zoom.toFixed(1)}x</span>
        </div>
      </div>

      {/* Tracks Area */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Track Labels */}
        <div className="w-24 shrink-0 border-r border-studio-border bg-studio-panel flex flex-col text-[11px] font-medium text-zinc-400">
          <div className="h-7 border-b border-studio-border px-3 flex items-center text-zinc-500">
            Time
          </div>
          <div className="h-16 border-b border-studio-border px-3 flex items-center">Video</div>
          <div className="h-14 border-b border-studio-border px-3 flex items-center">
            Waveform
          </div>
          <div className="flex-1 px-3 flex items-center">Subtitles</div>
        </div>

        {/* Scrollable Tracks */}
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
                  style={{ left: `${(t / duration) * 100}%` }}
                  className="absolute top-0 bottom-0 flex flex-col justify-between pointer-events-none"
                >
                  <span className="text-[10px] font-mono text-zinc-500 pl-1 pt-0.5">
                    {formatTime(t)}
                  </span>
                  <div className="w-px h-2 bg-zinc-700" />
                </div>
              ))}

              {/* Floating Quick-Delete Pill right above Selected Range */}
              {selectedRange && (
                <div
                  style={{ left: `${selectionCenterPct}%` }}
                  onMouseDown={(e) => e.stopPropagation()}
                  className="absolute top-0.5 -translate-x-1/2 z-40 flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-zinc-900/95 border border-amber-400/70 shadow-lg text-[10px]"
                >
                  <button
                    onClick={() => onDeleteRange(selectedRange)}
                    className="px-2 py-0.5 rounded-full bg-rose-500 hover:bg-rose-400 text-white font-semibold flex items-center gap-1 transition"
                  >
                    <Trash2 className="w-2.5 h-2.5" /> Delete
                  </button>
                  <button
                    onClick={() => onTestCutRange(selectedRange)}
                    className="px-1.5 py-0.5 rounded-full bg-studio-elevated hover:bg-zinc-700 text-cyan-300 flex items-center gap-0.5 transition"
                    title="Preview across this cut before deleting"
                  >
                    <Play className="w-2.5 h-2.5 fill-current" /> Test
                  </button>
                  <button
                    onClick={() => onKeepOnlyRange(selectedRange)}
                    className="px-1.5 py-0.5 rounded-full bg-studio-elevated hover:bg-zinc-700 text-zinc-200 flex items-center gap-0.5 transition"
                    title="Keep only this selected scene and delete everything else"
                  >
                    <Crop className="w-2.5 h-2.5" /> Keep Only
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

            {/* Video Filmstrip, Segments, Cuts & Interactive Range Selection */}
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
                      className="h-full flex-1 object-cover border-r border-black/30"
                      draggable={false}
                    />
                  ))}
                </div>

                {/* Clickable Manual Segments */}
                {manualSegments.map((seg) => {
                  const left = (seg.start / duration) * 100;
                  const width = ((seg.end - seg.start) / duration) * 100;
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
                      title={
                        seg.deleted
                          ? `Deleted scene (${formatTime(seg.start, true)}–${formatTime(seg.end, true)}) — Right-click to restore`
                          : `Scene (${formatTime(seg.start, true)}–${formatTime(seg.end, true)}) — Shift+Click/Drag to cut, Right-click for menu`
                      }
                      className={`absolute top-0 bottom-0 border-r border-cyan-400/50 transition cursor-pointer ${
                        seg.deleted ? 'cut-stripes' : ''
                      } ${isSelected ? 'ring-2 ring-inset ring-cyan-400 bg-cyan-400/10' : ''}`}
                    />
                  );
                })}

                {/* Highlighted Cut Ranges (Fillers, Silences & Deleted Manual Scenes) */}
                {cutRanges.map((cut, idx) => {
                  const left = (cut.start / duration) * 100;
                  const width = Math.max(0.25, ((cut.end - cut.start) / duration) * 100);
                  return (
                    <div
                      key={idx}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      title={`Cut: ${formatTime(cut.start, true)} – ${formatTime(cut.end, true)}`}
                      className="absolute top-0 bottom-0 cut-stripes border-x border-rose-500/80 pointer-events-none"
                    />
                  );
                })}

                {/* First Shift+Click Anchor Marker */}
                {shiftAnchor !== null && !selectedRange && (
                  <div
                    style={{ left: `${(shiftAnchor / duration) * 100}%` }}
                    className="absolute top-0 bottom-0 w-0.5 bg-amber-400 z-20 pointer-events-none shadow-[0_0_8px_rgba(251,191,36,0.9)]"
                  >
                    <span className="absolute top-0.5 left-1 px-1 rounded bg-amber-400 text-zinc-950 text-[9px] font-bold whitespace-nowrap">
                      IN {formatTime(shiftAnchor, true)}
                    </span>
                  </div>
                )}

                {/* Active Manual Range Selection with Draggable In / Out Handles */}
                {selectedRange && (
                  <div
                    style={{
                      left: `${(selectedRange.start / duration) * 100}%`,
                      width: `${Math.max(0.4, ((selectedRange.end - selectedRange.start) / duration) * 100)}%`,
                    }}
                    onContextMenu={handleVideoTrackContextMenu}
                    className="absolute top-0 bottom-0 bg-amber-400/25 border-y-2 border-amber-400 z-20"
                  >
                    {/* Left Drag Handle */}
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        dragRef.current = { kind: 'resize-left', fixedEnd: selectedRange.end };
                      }}
                      title="Drag to fine-tune cut start"
                      className="absolute left-0 top-0 bottom-0 w-2.5 -ml-1 bg-amber-400 hover:bg-amber-300 cursor-ew-resize flex items-center justify-center shadow"
                    >
                      <div className="w-0.5 h-5 bg-zinc-950/70 rounded-full" />
                    </div>

                    {/* Right Drag Handle */}
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        dragRef.current = { kind: 'resize-right', fixedStart: selectedRange.start };
                      }}
                      title="Drag to fine-tune cut end"
                      className="absolute right-0 top-0 bottom-0 w-2.5 -mr-1 bg-amber-400 hover:bg-amber-300 cursor-ew-resize flex items-center justify-center shadow"
                    >
                      <div className="w-0.5 h-5 bg-zinc-950/70 rounded-full" />
                    </div>
                  </div>
                )}

                {/* Split Plan Boundary Markers */}
                {splitParts.map((part, idx) =>
                  idx > 0 ? (
                    <div
                      key={part.id}
                      style={{ left: `${(part.start / duration) * 100}%` }}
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

            {/* Interactive WaveSurfer.js Waveform + Draggable Silence Regions Track */}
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
            <div className="flex-1 relative px-1.5 py-1.5">
              <div className="relative w-full h-full rounded-md bg-zinc-950/60 border border-zinc-800/70 overflow-hidden">
                {subtitles.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[11px] text-zinc-600">
                    Run Auto-Transcribe in Smart Cut, or hold Shift + Click/Drag on Video track to cut scenes manually
                  </div>
                ) : (
                  subtitles.map((cue) => {
                    const left = (cue.start / duration) * 100;
                    const width = Math.max(0.6, ((cue.end - cue.start) / duration) * 100);
                    return (
                      <div
                        key={cue.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSeek(cue.start);
                        }}
                        style={{ left: `${left}%`, width: `${width}%` }}
                        title={cue.text}
                        className="absolute top-1 bottom-1 rounded bg-indigo-500/30 border border-indigo-400/60 px-1.5 flex items-center overflow-hidden hover:bg-indigo-500/45 cursor-pointer"
                      >
                        <span className="text-[10px] text-indigo-100 truncate">{cue.text}</span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Playhead Needle */}
            <div
              style={{ left: `${playheadPct}%` }}
              className="absolute top-0 bottom-0 w-0.5 bg-white z-30 pointer-events-none shadow-[0_0_8px_rgba(255,255,255,0.8)]"
            >
              <div className="w-3 h-3 -ml-[5px] bg-cyan-400 rotate-45 -mt-1 rounded-[2px] border border-white" />
            </div>
          </div>
        </div>
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 rounded-xl bg-studio-panel border border-studio-border shadow-2xl py-1.5 text-xs text-zinc-200"
        >
          <div className="px-3 py-1 text-[10px] font-mono text-zinc-500 border-b border-studio-border mb-1">
            At {formatTime(contextMenu.time, true)}
          </div>

          {selectedRange && contextMenu.inSelectedRange ? (
            <>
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
                    <>
                      <RotateCcw className="w-3.5 h-3.5" /> Restore This Scene
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" /> Delete This Segment
                    </>
                  )}
                </button>
              )}

              {contextMenu.segment && contextMenu.segment.deleted && (
                <button
                  onClick={() => {
                    onTestCutRange({
                      start: contextMenu.segment!.start,
                      end: contextMenu.segment!.end,
                    });
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-studio-elevated text-cyan-300 flex items-center gap-2"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Preview Cut Join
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
                <Check className="w-3.5 h-3.5 text-amber-400" /> Mark Cut Start Here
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
                  <Check className="w-3.5 h-3.5" /> Mark Cut End Here
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
