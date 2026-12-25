import React, { useEffect, useRef } from 'react';
import { Gauge, Image as ImageIcon, Mic, Tag, ZoomIn } from 'lucide-react';
import {
  PipOverlayItem,
  ProductTagOverlay,
  SpeedRampSegment,
  VoiceoverTrack,
  ZoomCue,
} from '../api/studioExtras';
import { formatTime } from '../utils/time';

interface MotionTimelineStripProps {
  duration: number;
  currentTime: number;
  speedRamps: SpeedRampSegment[];
  zoomCues: ZoomCue[];
  voiceoverTracks: VoiceoverTrack[];
  productTags: ProductTagOverlay[];
  pipOverlays: PipOverlayItem[];
  onSeek: (time: number) => void;
  onUpdateSpeedRamp: (id: string, patch: Partial<SpeedRampSegment>) => void;
  onUpdateZoomCue: (id: string, patch: Partial<ZoomCue>) => void;
  onUpdateVoiceover: (id: string, patch: Partial<VoiceoverTrack>) => void;
  onUpdateProductTag: (id: string, patch: Partial<ProductTagOverlay>) => void;
  onUpdatePipOverlay: (id: string, patch: Partial<PipOverlayItem>) => void;
}

type StripDrag =
  | { kind: 'ramp-start'; id: string; fixedEnd: number }
  | { kind: 'ramp-end'; id: string; fixedStart: number }
  | { kind: 'zoom-start'; id: string; fixedEnd: number }
  | { kind: 'zoom-end'; id: string; fixedStart: number }
  | { kind: 'vo-move'; id: string; offsetSec: number }
  | { kind: 'tag-start'; id: string; fixedEnd: number }
  | { kind: 'tag-end'; id: string; fixedStart: number }
  | { kind: 'pip-start'; id: string; fixedEnd: number }
  | { kind: 'pip-end'; id: string; fixedStart: number };

export const MotionTimelineStrip: React.FC<MotionTimelineStripProps> = ({
  duration,
  currentTime,
  speedRamps,
  zoomCues,
  voiceoverTracks,
  productTags,
  pipOverlays,
  onSeek,
  onUpdateSpeedRamp,
  onUpdateZoomCue,
  onUpdateVoiceover,
  onUpdateProductTag,
  onUpdatePipOverlay,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<StripDrag | null>(null);
  const safeDur = Math.max(0.1, duration);

  const hasMotion = speedRamps.length > 0 || zoomCues.length > 0;
  const hasVo = voiceoverTracks.length > 0;
  const hasOverlays = productTags.length > 0 || pipOverlays.length > 0;
  const anyVisible = hasMotion || hasVo || hasOverlays;

  useEffect(() => {
    const timeFromX = (clientX: number): number => {
      const el = trackRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      return Number((ratio * safeDur).toFixed(2));
    };

    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const t = timeFromX(e.clientX);
      if (d.kind === 'ramp-start') {
        onUpdateSpeedRamp(d.id, { start: Math.max(0, Math.min(d.fixedEnd - 0.15, t)) });
      } else if (d.kind === 'ramp-end') {
        onUpdateSpeedRamp(d.id, { end: Math.min(safeDur, Math.max(d.fixedStart + 0.15, t)) });
      } else if (d.kind === 'zoom-start') {
        onUpdateZoomCue(d.id, { start: Math.max(0, Math.min(d.fixedEnd - 0.15, t)) });
      } else if (d.kind === 'zoom-end') {
        onUpdateZoomCue(d.id, { end: Math.min(safeDur, Math.max(d.fixedStart + 0.15, t)) });
      } else if (d.kind === 'vo-move') {
        const nextStart = Math.max(0, Math.min(safeDur - 0.2, Number((t - d.offsetSec).toFixed(2))));
        onUpdateVoiceover(d.id, { start_time: nextStart });
      } else if (d.kind === 'tag-start') {
        onUpdateProductTag(d.id, { start: Math.max(0, Math.min(d.fixedEnd - 0.15, t)) });
      } else if (d.kind === 'tag-end') {
        onUpdateProductTag(d.id, { end: Math.min(safeDur, Math.max(d.fixedStart + 0.15, t)) });
      } else if (d.kind === 'pip-start') {
        onUpdatePipOverlay(d.id, { start: Math.max(0, Math.min(d.fixedEnd - 0.15, t)) });
      } else if (d.kind === 'pip-end') {
        onUpdatePipOverlay(d.id, { end: Math.min(safeDur, Math.max(d.fixedStart + 0.15, t)) });
      }
    };

    const onUp = () => {
      dragRef.current = null;
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [
    safeDur,
    onUpdateSpeedRamp,
    onUpdateZoomCue,
    onUpdateVoiceover,
    onUpdateProductTag,
    onUpdatePipOverlay,
  ]);

  if (!anyVisible) return null;

  const playheadPct = Math.min(100, Math.max(0, (currentTime / safeDur) * 100));

  return (
    <div className="shrink-0 border-t border-studio-border bg-studio-panel flex select-none">
      {/* Left track labels (matches Timeline w-24 column) */}
      <div className="w-24 shrink-0 border-r border-studio-border flex flex-col text-[10px] font-medium">
        {hasMotion && (
          <div className="h-7 border-b border-studio-border px-2.5 flex items-center text-amber-300 truncate">
            Ramp / Zoom
          </div>
        )}
        {hasVo && (
          <div className="h-7 border-b border-studio-border px-2.5 flex items-center text-rose-300 truncate">
            Voiceover
          </div>
        )}
        {hasOverlays && (
          <div className="h-7 px-2.5 flex items-center text-emerald-300 truncate">
            Tags / PiP
          </div>
        )}
      </div>

      {/* Right bars */}
      <div ref={trackRef} className="flex-1 relative bg-studio-bg overflow-hidden">
        {hasMotion && (
          <div className="h-7 border-b border-studio-border relative px-1.5 py-0.5">
            <div className="relative w-full h-full">
              {speedRamps.map((r) => {
                const left = (r.start / safeDur) * 100;
                const width = Math.max(1.5, ((r.end - r.start) / safeDur) * 100);
                return (
                  <div
                    key={r.id}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    onClick={() => onSeek(r.start)}
                    title={`${r.label} (${formatTime(r.start, true)}–${formatTime(r.end, true)})`}
                    className={`absolute top-0 bottom-0 rounded bg-amber-400/25 border border-amber-400/75 px-1 flex items-center gap-1 cursor-pointer ${
                      r.enabled ? 'opacity-100' : 'opacity-40'
                    }`}
                  >
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = { kind: 'ramp-start', id: r.id, fixedEnd: r.end };
                      }}
                      className="w-1.5 h-full -ml-1 bg-amber-300 cursor-ew-resize rounded-l shrink-0"
                    />
                    <Gauge className="w-2.5 h-2.5 text-amber-200 shrink-0" />
                    <span className="text-[9px] text-amber-100 font-medium truncate">{r.label}</span>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = { kind: 'ramp-end', id: r.id, fixedStart: r.start };
                      }}
                      className="w-1.5 h-full -mr-1 ml-auto bg-amber-300 cursor-ew-resize rounded-r shrink-0"
                    />
                  </div>
                );
              })}

              {zoomCues.map((z) => {
                const left = (z.start / safeDur) * 100;
                const width = Math.max(1.5, ((z.end - z.start) / safeDur) * 100);
                return (
                  <div
                    key={z.id}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    onClick={() => onSeek(z.start)}
                    title={`${z.label} ${z.scale}x (${formatTime(z.start, true)}–${formatTime(z.end, true)})`}
                    className={`absolute top-0 bottom-0 rounded bg-cyan-400/25 border border-cyan-400/75 px-1 flex items-center gap-1 cursor-pointer ${
                      z.enabled ? 'opacity-100' : 'opacity-40'
                    }`}
                  >
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = { kind: 'zoom-start', id: z.id, fixedEnd: z.end };
                      }}
                      className="w-1.5 h-full -ml-1 bg-cyan-300 cursor-ew-resize rounded-l shrink-0"
                    />
                    <ZoomIn className="w-2.5 h-2.5 text-cyan-200 shrink-0" />
                    <span className="text-[9px] text-cyan-100 font-medium truncate">
                      {z.label} {z.scale}x
                    </span>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = { kind: 'zoom-end', id: z.id, fixedStart: z.start };
                      }}
                      className="w-1.5 h-full -mr-1 ml-auto bg-cyan-300 cursor-ew-resize rounded-r shrink-0"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {hasVo && (
          <div className="h-7 border-b border-studio-border relative px-1.5 py-0.5">
            <div className="relative w-full h-full">
              {voiceoverTracks.map((vo) => {
                const left = (vo.start_time / safeDur) * 100;
                const width = Math.max(2, ((vo.duration || 2) / safeDur) * 100);
                return (
                  <div
                    key={vo.id}
                    style={{ left: `${left}%`, width: `${Math.min(100 - left, width)}%` }}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      const el = trackRef.current;
                      if (!el) return;
                      const rect = el.getBoundingClientRect();
                      const clickT = ((e.clientX - rect.left) / Math.max(1, rect.width)) * safeDur;
                      dragRef.current = {
                        kind: 'vo-move',
                        id: vo.id,
                        offsetSec: Math.max(0, clickT - vo.start_time),
                      };
                    }}
                    onClick={() => onSeek(vo.start_time)}
                    title={`Drag to move ${vo.label} (starts at ${formatTime(vo.start_time, true)})`}
                    className={`absolute top-0 bottom-0 rounded bg-rose-500/30 border border-rose-400/75 px-1.5 flex items-center gap-1 cursor-grab active:cursor-grabbing ${
                      vo.enabled ? 'opacity-100' : 'opacity-40'
                    }`}
                  >
                    <Mic className="w-2.5 h-2.5 text-rose-200 shrink-0" />
                    <span className="text-[9px] text-rose-100 font-medium truncate">
                      {vo.label} ({vo.duration.toFixed(1)}s)
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {hasOverlays && (
          <div className="h-7 relative px-1.5 py-0.5">
            <div className="relative w-full h-full">
              {productTags.map((t) => {
                const left = (t.start / safeDur) * 100;
                const width = Math.max(1.5, ((t.end - t.start) / safeDur) * 100);
                return (
                  <div
                    key={t.id}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    onClick={() => onSeek(t.start)}
                    className={`absolute top-0 bottom-0 rounded bg-fuchsia-500/25 border border-fuchsia-400/75 px-1 flex items-center gap-1 cursor-pointer ${
                      t.enabled ? 'opacity-100' : 'opacity-40'
                    }`}
                  >
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = { kind: 'tag-start', id: t.id, fixedEnd: t.end };
                      }}
                      className="w-1.5 h-full -ml-1 bg-fuchsia-300 cursor-ew-resize rounded-l shrink-0"
                    />
                    <Tag className="w-2.5 h-2.5 text-fuchsia-200 shrink-0" />
                    <span className="text-[9px] text-fuchsia-100 truncate">
                      {t.brand || t.product}
                    </span>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = { kind: 'tag-end', id: t.id, fixedStart: t.start };
                      }}
                      className="w-1.5 h-full -mr-1 ml-auto bg-fuchsia-300 cursor-ew-resize rounded-r shrink-0"
                    />
                  </div>
                );
              })}

              {pipOverlays.map((p) => {
                const left = (p.start / safeDur) * 100;
                const width = Math.max(1.5, ((p.end - p.start) / safeDur) * 100);
                return (
                  <div
                    key={p.id}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    onClick={() => onSeek(p.start)}
                    className={`absolute top-0 bottom-0 rounded bg-emerald-500/25 border border-emerald-400/75 px-1 flex items-center gap-1 cursor-pointer ${
                      p.enabled ? 'opacity-100' : 'opacity-40'
                    }`}
                  >
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = { kind: 'pip-start', id: p.id, fixedEnd: p.end };
                      }}
                      className="w-1.5 h-full -ml-1 bg-emerald-300 cursor-ew-resize rounded-l shrink-0"
                    />
                    <ImageIcon className="w-2.5 h-2.5 text-emerald-200 shrink-0" />
                    <span className="text-[9px] text-emerald-100 truncate">{p.label}</span>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        dragRef.current = { kind: 'pip-end', id: p.id, fixedStart: p.start };
                      }}
                      className="w-1.5 h-full -mr-1 ml-auto bg-emerald-300 cursor-ew-resize rounded-r shrink-0"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Synced Playhead Line */}
        <div
          style={{ left: `${playheadPct}%` }}
          className="absolute top-0 bottom-0 w-0.5 bg-white/90 z-20 pointer-events-none"
        />
      </div>
    </div>
  );
};
