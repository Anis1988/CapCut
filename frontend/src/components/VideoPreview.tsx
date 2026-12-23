import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FastForward,
  Loader2,
  Pause,
  Play,
  Rewind,
  Scissors,
  Sparkles,
  Subtitles,
  UploadCloud,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  AudioSettings,
  ProjectMetadata,
  SubtitleCue,
  SubtitleStyle,
  TimeRange,
  VideoAdjustments,
} from '../types/editor';
import { formatTime } from '../utils/time';

interface VideoPreviewProps {
  project: ProjectMetadata | null;
  uploading: boolean;
  currentTime: number;
  isPlaying: boolean;
  skipCuts: boolean;
  cutRanges: TimeRange[];
  subtitles: SubtitleCue[];
  subtitleStyle: SubtitleStyle;
  adjustments: VideoAdjustments;
  audio: AudioSettings;
  onUploadFile: (file: File) => void;
  onTimeUpdate: (time: number) => void;
  onPlayStateChange: (playing: boolean) => void;
  onToggleSkipCuts: () => void;
  onSplitAtPlayhead: () => void;
  videoRef: React.RefObject<HTMLVideoElement>;
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({
  project,
  uploading,
  currentTime,
  isPlaying,
  skipCuts,
  cutRanges,
  subtitles,
  subtitleStyle,
  adjustments,
  audio,
  onUploadFile,
  onTimeUpdate,
  onPlayStateChange,
  onToggleSkipCuts,
  onSplitAtPlayhead,
  videoRef,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [muted, setMuted] = useState(false);

  // Sync playback rate & volume
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.playbackRate = Math.max(0.25, Math.min(4.0, adjustments.speed));
    vid.volume = muted ? 0 : Math.min(1, Math.max(0, audio.volume));
  }, [adjustments.speed, audio.volume, muted, videoRef, project]);

  // Real-time cut skipping + currentTime updates
  const handleTimeUpdate = () => {
    const vid = videoRef.current;
    if (!vid) return;
    const t = vid.currentTime;

    if (skipCuts && !vid.paused && cutRanges.length > 0) {
      const hit = cutRanges.find((r) => t >= r.start && t < r.end - 0.03);
      if (hit) {
        if (project && hit.end >= project.duration - 0.05) {
          vid.pause();
          onPlayStateChange(false);
          return;
        }
        vid.currentTime = hit.end + 0.01;
        onTimeUpdate(hit.end + 0.01);
        return;
      }
    }
    onTimeUpdate(t);
  };

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid.play().catch(() => {});
      onPlayStateChange(true);
    } else {
      vid.pause();
      onPlayStateChange(false);
    }
  };

  const seekBy = (delta: number) => {
    const vid = videoRef.current;
    if (!vid || !project) return;
    const next = Math.max(0, Math.min(project.duration, vid.currentTime + delta));
    vid.currentTime = next;
    onTimeUpdate(next);
  };

  const activeCue = useMemo(() => {
    if (!subtitleStyle.enabled) return null;
    return subtitles.find((c) => currentTime >= c.start && currentTime <= c.end) || null;
  }, [subtitles, subtitleStyle.enabled, currentTime]);

  const cssFilter = useMemo(() => {
    let b = 1 + adjustments.brightness;
    let c = adjustments.contrast;
    let s = adjustments.saturation;
    let extra = '';
    if (adjustments.preset === 'cinematic') {
      c *= 1.12;
      s *= 0.88;
      extra = ' sepia(0.08)';
    } else if (adjustments.preset === 'vibrant') {
      c *= 1.08;
      s *= 1.32;
    } else if (adjustments.preset === 'bw') {
      s = 0;
      c *= 1.15;
    } else if (adjustments.preset === 'warm') {
      extra = ' sepia(0.18)';
    } else if (adjustments.preset === 'cool') {
      extra = ' hue-rotate(12deg)';
    }
    return `brightness(${b.toFixed(2)}) contrast(${c.toFixed(2)}) saturate(${s.toFixed(2)})${extra}`;
  }, [adjustments]);

  const frameAspectStyle = useMemo<React.CSSProperties>(() => {
    if (!project) return {};
    switch (adjustments.aspect_ratio) {
      case '9:16':
        return { aspectRatio: '9 / 16', height: '100%', maxHeight: '100%' };
      case '16:9':
        return { aspectRatio: '16 / 9', width: '100%', maxHeight: '100%' };
      case '1:1':
        return { aspectRatio: '1 / 1', height: '100%', maxHeight: '100%' };
      case '4:5':
        return { aspectRatio: '4 / 5', height: '100%', maxHeight: '100%' };
      default:
        return {
          aspectRatio: `${project.width} / ${project.height}`,
          maxHeight: '100%',
          maxWidth: '100%',
        };
    }
  }, [adjustments.aspect_ratio, project]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onUploadFile(file);
  };

  if (!project) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-studio-bg">
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onUploadFile(f);
          }}
        />
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => !uploading && fileInputRef.current?.click()}
          className={`w-full max-w-xl rounded-2xl border-2 border-dashed p-10 text-center cursor-pointer transition ${
            dragOver
              ? 'border-cyan-400 bg-cyan-400/10'
              : 'border-studio-border bg-studio-panel/80 hover:border-zinc-600'
          }`}
        >
          {uploading ? (
            <div className="flex flex-col items-center gap-3 py-6">
              <Loader2 className="w-10 h-10 text-cyan-400 animate-spin" />
              <div className="text-base font-medium text-white">Analyzing video & generating waveform...</div>
              <div className="text-xs text-zinc-400">Large videos may take a few seconds</div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-cyan-400/10 border border-cyan-400/30 flex items-center justify-center text-cyan-400">
                <UploadCloud className="w-7 h-7" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-white">Drop a video here to start editing</h2>
                <p className="text-sm text-zinc-400 mt-1">
                  MP4, MOV, MKV, WebM — runs 100% locally with FFmpeg & Whisper
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2.5 w-full pt-3 text-left">
                <div className="p-3 rounded-xl bg-studio-bg border border-studio-border">
                  <Sparkles className="w-4 h-4 text-amber-400 mb-1.5" />
                  <div className="text-xs font-medium text-zinc-200">Auto-Cut Fillers</div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    Remove “hmm”, “hein”, “uh” & silent gaps
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-studio-bg border border-studio-border">
                  <Subtitles className="w-4 h-4 text-cyan-400 mb-1.5" />
                  <div className="text-xs font-medium text-zinc-200">Auto-Subtitles</div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    Word-level karaoke & Hormozi captions
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-studio-bg border border-studio-border">
                  <Scissors className="w-4 h-4 text-emerald-400 mb-1.5" />
                  <div className="text-xs font-medium text-zinc-200">Smart Splitter</div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    Turn an 8-min video into clean shorts
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-studio-bg">
      {/* Stage Canvas */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden">
        <div
          style={frameAspectStyle}
          className="relative bg-black rounded-xl overflow-hidden shadow-2xl border border-studio-border flex items-center justify-center max-h-full max-w-full"
        >
          {/* Blurred background preview for Blur reframe mode */}
          {adjustments.reframe_mode === 'blur' && adjustments.aspect_ratio !== 'original' && (
            <video
              src={project.video_url}
              muted
              className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-60 pointer-events-none"
            />
          )}

          <video
            ref={videoRef}
            src={project.video_url}
            onTimeUpdate={handleTimeUpdate}
            onPlay={() => onPlayStateChange(true)}
            onPause={() => onPlayStateChange(false)}
            onClick={togglePlay}
            style={{ filter: cssFilter }}
            className={`relative z-10 w-full h-full cursor-pointer ${
              adjustments.reframe_mode === 'crop' && adjustments.aspect_ratio !== 'original'
                ? 'object-cover'
                : 'object-contain'
            }`}
          />

          {/* Live Animated Subtitle / Karaoke Overlay */}
          {activeCue && (
            <div
              style={{ top: `${subtitleStyle.position_y}%` }}
              className="absolute left-4 right-4 -translate-y-1/2 z-20 pointer-events-none flex justify-center text-center"
            >
              <div
                style={{
                  fontSize: `${Math.max(14, Math.round(subtitleStyle.font_size * 0.42))}px`,
                  fontFamily: subtitleStyle.font_name,
                  color: subtitleStyle.primary_color,
                  backgroundColor:
                    subtitleStyle.preset === 'classic' ? 'rgba(0, 0, 0, 0.72)' : 'transparent',
                  padding: subtitleStyle.preset === 'classic' ? '4px 12px' : '0',
                  borderRadius: subtitleStyle.preset === 'classic' ? '6px' : '0',
                  textShadow:
                    subtitleStyle.preset === 'neon'
                      ? `0 0 12px ${subtitleStyle.highlight_color}, 0 2px 4px #000`
                      : `0 2px 6px ${subtitleStyle.outline_color}, 0 0 3px ${subtitleStyle.outline_color}`,
                  WebkitTextStroke:
                    subtitleStyle.preset === 'hormozi'
                      ? `1px ${subtitleStyle.outline_color}`
                      : undefined,
                }}
                className={`leading-tight max-w-[92%] ${
                  subtitleStyle.preset === 'minimal' ? 'font-medium' : 'font-extrabold'
                } ${subtitleStyle.uppercase ? 'uppercase tracking-wide' : ''}`}
              >
                {subtitleStyle.preset === 'hormozi' || subtitleStyle.preset === 'karaoke' ? (
                  activeCue.words.length > 0 ? (
                    <span className="inline-flex flex-wrap justify-center gap-x-1.5 gap-y-0.5">
                      {activeCue.words.map((w) => {
                        const isActive = currentTime >= w.start && currentTime <= w.end + 0.05;
                        return (
                          <span
                            key={w.id}
                            style={{
                              color: isActive
                                ? subtitleStyle.highlight_color
                                : subtitleStyle.primary_color,
                              transform:
                                isActive && subtitleStyle.preset === 'hormozi'
                                  ? 'scale(1.12)'
                                  : 'scale(1)',
                            }}
                            className="inline-block transition-transform duration-75"
                          >
                            {w.text}
                          </span>
                        );
                      })}
                    </span>
                  ) : (
                    activeCue.text
                  )
                ) : (
                  activeCue.text
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Transport Controls Bar */}
      <div className="h-12 shrink-0 border-t border-studio-border bg-studio-panel/90 px-4 flex items-center justify-between gap-3 select-none">
        <div className="flex items-center gap-2 text-xs font-mono text-zinc-300 min-w-[140px]">
          <span className="text-cyan-400 font-semibold">{formatTime(currentTime, true)}</span>
          <span className="text-zinc-600">/</span>
          <span>{formatTime(project.duration, true)}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => seekBy(-5)}
            title="Back 5s (J)"
            className="p-2 rounded-lg text-zinc-300 hover:bg-studio-elevated transition"
          >
            <Rewind className="w-4 h-4" />
          </button>
          <button
            onClick={togglePlay}
            title="Play / Pause (Space)"
            className="w-9 h-9 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 flex items-center justify-center transition shadow"
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
          </button>
          <button
            onClick={() => seekBy(5)}
            title="Forward 5s (L)"
            className="p-2 rounded-lg text-zinc-300 hover:bg-studio-elevated transition"
          >
            <FastForward className="w-4 h-4" />
          </button>
          <div className="h-5 w-px bg-studio-border mx-1" />
          <button
            onClick={onSplitAtPlayhead}
            title="Split clip at playhead (S)"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border transition"
          >
            <Scissors className="w-3.5 h-3.5 text-cyan-400" />
            Split (S)
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onToggleSkipCuts}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition ${
              skipCuts
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-studio-elevated text-zinc-400 border-studio-border'
            }`}
            title="When enabled, preview playback jumps over deleted fillers & silences"
          >
            Skip Cuts: {skipCuts ? 'ON' : 'OFF'}
          </button>
          <button
            onClick={() => setMuted((m) => !m)}
            className="p-2 rounded-lg text-zinc-300 hover:bg-studio-elevated transition"
            title="Mute / Unmute"
          >
            {muted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </div>
  );
};
