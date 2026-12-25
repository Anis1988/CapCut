import React, { useEffect, useRef } from 'react';
import WaveSurfer from 'wavesurfer.js';
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js';
import { SilenceGap } from '../types/editor';

interface WaveformTrackProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  silences: SilenceGap[];
  onSeek: (time: number) => void;
  onUpdateSilenceRange?: (id: string, cutStart: number, cutEnd: number) => void;
  onToggleSilence?: (id: string) => void;
}

export const WaveformTrack: React.FC<WaveformTrackProps> = ({
  peaks,
  duration,
  currentTime,
  silences,
  onSeek,
  onUpdateSilenceRange,
  onToggleSilence,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const regionsRef = useRef<RegionsPlugin | null>(null);
  const onSeekRef = useRef(onSeek);
  const onUpdateRef = useRef(onUpdateSilenceRange);
  const onToggleRef = useRef(onToggleSilence);

  onSeekRef.current = onSeek;
  onUpdateRef.current = onUpdateSilenceRange;
  onToggleRef.current = onToggleSilence;

  // Initialize WaveSurfer v7 canvas using pre-extracted backend peaks (zero browser audio decode lag)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || duration <= 0.05) return;

    const regions = RegionsPlugin.create();
    const ws = WaveSurfer.create({
      container: el,
      height: 44,
      waveColor: 'rgba(34, 211, 238, 0.58)',
      progressColor: 'rgba(34, 211, 238, 0.95)',
      cursorColor: 'transparent',
      cursorWidth: 0,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      interact: true,
      dragToSeek: true,
      peaks: [peaks.length > 0 ? peaks : [0.05]],
      duration,
      plugins: [regions],
    });

    ws.on('interaction', (newTime: number) => {
      onSeekRef.current(Math.max(0, Math.min(duration, newTime)));
    });

    regions.on('region-updated', (region) => {
      if (onUpdateRef.current && region.id.startsWith('sil_')) {
        const s = Number(Math.max(0, region.start).toFixed(3));
        const e = Number(Math.min(duration, Math.max(s + 0.1, region.end)).toFixed(3));
        onUpdateRef.current(region.id, s, e);
      }
    });

    regions.on('region-clicked', (region, e) => {
      e.stopPropagation();
      if (e.shiftKey && onToggleRef.current) {
        onToggleRef.current(region.id);
      } else {
        onSeekRef.current(region.start);
      }
    });

    wsRef.current = ws;
    regionsRef.current = regions;

    return () => {
      ws.destroy();
      wsRef.current = null;
      regionsRef.current = null;
    };
  }, [peaks, duration]);

  // Sync playhead progress bar inside WaveSurfer
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || duration <= 0.05) return;
    try {
      ws.setTime(Math.max(0, Math.min(duration, currentTime)));
    } catch {
      // Ignore if WaveSurfer is tearing down
    }
  }, [currentTime, duration]);

  // Sync silence regions (draggable resize handles to fine-tune gap cut edges)
  useEffect(() => {
    const regions = regionsRef.current;
    if (!regions) return;
    regions.clearRegions();
    for (const sil of silences) {
      regions.addRegion({
        id: sil.id,
        start: sil.cut_start,
        end: sil.cut_end,
        drag: false,
        resize: true,
        color: sil.deleted ? 'rgba(244, 63, 94, 0.36)' : 'rgba(251, 191, 36, 0.22)',
      });
    }
  }, [silences]);

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) => e.stopPropagation()}
      title="Interactive WaveSurfer waveform — drag silence edges to trim, Shift+Click a gap to toggle cut"
      className="w-full h-full rounded-md bg-zinc-950/90 border border-zinc-800/80 overflow-hidden"
    />
  );
};
