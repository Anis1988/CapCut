import React, { useMemo, useRef, useState } from 'react';
import {
  RotateCcw,
  Scissors,
  Trash2,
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

interface TimelineProps {
  project: ProjectMetadata;
  currentTime: number;
  manualSegments: ManualSegment[];
  selectedSegmentId: string | null;
  cutRanges: TimeRange[];
  silences: SilenceGap[];
  subtitles: SubtitleCue[];
  splitParts: SplitPart[];
  onSeek: (time: number) => void;
  onSelectSegment: (id: string | null) => void;
  onSplitAtPlayhead: () => void;
  onToggleDeleteSegment: (id: string) => void;
  onRestoreAllCuts: () => void;
}

export const Timeline: React.FC<TimelineProps> = ({
  project,
  currentTime,
  manualSegments,
  selectedSegmentId,
  cutRanges,
  silences,
  subtitles,
  splitParts,
  onSeek,
  onSelectSegment,
  onSplitAtPlayhead,
  onToggleDeleteSegment,
  onRestoreAllCuts,
}) => {
  const [zoom, setZoom] = useState(1);
  const trackScrollRef = useRef<HTMLDivElement>(null);
  const trackInnerRef = useRef<HTMLDivElement>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const duration = Math.max(0.1, project.duration);

  const seekFromClientX = (clientX: number) => {
    const el = trackInnerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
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

  return (
    <section className="h-64 shrink-0 border-t border-studio-border bg-studio-panel flex flex-col select-none">
      {/* Timeline Toolbar */}
      <div className="h-10 shrink-0 border-b border-studio-border px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            onClick={onSplitAtPlayhead}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border transition"
          >
            <Scissors className="w-3.5 h-3.5 text-cyan-400" />
            Split Clip
          </button>

          {selectedSeg && (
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

          {cutRanges.length > 0 && (
            <button
              onClick={onRestoreAllCuts}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-zinc-400 hover:text-zinc-200 hover:bg-studio-elevated transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore All Cuts ({cutRanges.length})
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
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
          <div className="h-14 border-b border-studio-border px-3 flex items-center">Audio</div>
          <div className="flex-1 px-3 flex items-center">Subtitles</div>
        </div>

        {/* Scrollable Tracks */}
        <div ref={trackScrollRef} className="flex-1 overflow-x-auto overflow-y-hidden relative bg-studio-bg">
          <div
            ref={trackInnerRef}
            style={{ width: `${zoom * 100}%`, minWidth: '100%' }}
            className="relative h-full flex flex-col"
            onMouseDown={(e) => {
              setIsScrubbing(true);
              seekFromClientX(e.clientX);
            }}
            onMouseMove={(e) => {
              if (isScrubbing) seekFromClientX(e.clientX);
            }}
            onMouseUp={() => setIsScrubbing(false)}
            onMouseLeave={() => setIsScrubbing(false)}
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
            </div>

            {/* Video Filmstrip & Manual Segments Track */}
            <div className="h-16 border-b border-studio-border relative p-1.5">
              <div className="relative w-full h-full rounded-lg overflow-hidden border border-zinc-700/80 bg-zinc-900">
                {/* Filmstrip thumbnails */}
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

                {/* Highlighted Cut Ranges (Fillers & Silences) */}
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

            {/* Audio Waveform Track */}
            <div className="h-14 border-b border-studio-border relative px-1.5 py-1">
              <div className="relative w-full h-full rounded-md bg-zinc-950/80 border border-zinc-800/80 flex items-center overflow-hidden px-0.5">
                {project.waveform.map((peak, i) => (
                  <div
                    key={i}
                    style={{ height: `${Math.max(8, Math.round(peak * 100))}%` }}
                    className="flex-1 mx-[0.5px] rounded-full bg-cyan-400/65"
                  />
                ))}

                {/* Silence gap overlays */}
                {silences.map((sil) => {
                  const left = (sil.cut_start / duration) * 100;
                  const width = Math.max(0.2, ((sil.cut_end - sil.cut_start) / duration) * 100);
                  return (
                    <div
                      key={sil.id}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      className={`absolute top-0 bottom-0 pointer-events-none ${
                        sil.deleted
                          ? 'bg-rose-500/35 border-x border-rose-400/70'
                          : 'bg-amber-400/20 border-x border-amber-400/40'
                      }`}
                    />
                  );
                })}
              </div>
            </div>

            {/* Subtitles Track */}
            <div className="flex-1 relative px-1.5 py-1.5">
              <div className="relative w-full h-full rounded-md bg-zinc-950/60 border border-zinc-800/70 overflow-hidden">
                {subtitles.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[11px] text-zinc-600">
                    Run Auto-Transcribe in the Smart Cut tab to generate word-level subtitles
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
    </section>
  );
};
