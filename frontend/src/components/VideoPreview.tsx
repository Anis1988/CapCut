import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  FastForward,
  Loader2,
  Pause,
  Play,
  RefreshCw,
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
  uploadProgress: number;
  rebuildingPreview: boolean;
  currentTime: number;
  isPlaying: boolean;
  skipCuts: boolean;
  cutRanges: TimeRange[];
  subtitles: SubtitleCue[];
  subtitleStyle: SubtitleStyle;
  adjustments: VideoAdjustments;
  audio: AudioSettings;
  onUploadFile: (file: File) => void;
  onRebuildPreview: () => void;
  onTimeUpdate: (time: number) => void;
  onPlayStateChange: (playing: boolean) => void;
  onToggleSkipCuts: () => void;
  onSplitAtPlayhead: () => void;
  videoRef: React.RefObject<HTMLVideoElement>;
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({
  project,
  uploading,
  uploadProgress,
  rebuildingPreview,
  currentTime,
  isPlaying,
  skipCuts,
  cutRanges,
  subtitles,
  subtitleStyle,
  adjustments,
  audio,
  onUploadFile,
  onRebuildPreview,
  onTimeUpdate,
  onPlayStateChange,
  onToggleSkipCuts,
  onSplitAtPlayhead,
  videoRef,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const blurVideoRef = useRef<HTMLVideoElement>(null);
  const autoRebuiltForProjectRef = useRef<string | null>(null);

  const [dragOver, setDragOver] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  // Reset media error whenever a new video URL loads
  useEffect(() => {
    setVideoError(null);
  }, [project?.video_url]);

  // Measure available preview stage area so the video frame never collapses in flexbox
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({
        width: Math.max(0, rect.width - 32),
        height: Math.max(0, rect.height - 32),
      });
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project]);

  // Compute exact fitted pixel dimensions for the active aspect ratio
  const frameDimensions = useMemo(() => {
    if (!project) return { width: 640, height: 360 };
    let ratio = project.width / Math.max(1, project.height);
    if (adjustments.aspect_ratio === '16:9') ratio = 16 / 9;
    else if (adjustments.aspect_ratio === '9:16') ratio = 9 / 16;
    else if (adjustments.aspect_ratio === '1:1') ratio = 1;
    else if (adjustments.aspect_ratio === '4:5') ratio = 4 / 5;

    const availW = stageSize.width > 0 ? stageSize.width : 640;
    const availH = stageSize.height > 0 ? stageSize.height : 360;
    const stageRatio = availW / Math.max(1, availH);

    if (stageRatio > ratio) {
      const height = Math.floor(availH);
      const width = Math.floor(height * ratio);
      return { width: Math.max(120, width), height: Math.max(120, height) };
    }
    const width = Math.floor(availW);
    const height = Math.floor(width / ratio);
    return { width: Math.max(120, width), height: Math.max(120, height) };
  }, [project, stageSize, adjustments.aspect_ratio]);

  // Sync playback rate & volume
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.playbackRate = Math.max(0.25, Math.min(4.0, adjustments.speed));
    vid.volume = muted ? 0 : Math.min(1, Math.max(0, audio.volume));
    if (blurVideoRef.current) {
      blurVideoRef.current.playbackRate = vid.playbackRate;
    }
  }, [adjustments.speed, audio.volume, muted, videoRef, project]);

  // Real-time cut skipping + currentTime updates
  const handleTimeUpdate = () => {
    const vid = videoRef.current;
    if (!vid) return;
    const t = vid.currentTime;

    if (blurVideoRef.current && Math.abs(blurVideoRef.current.currentTime - t) > 0.25) {
      blurVideoRef.current.currentTime = t;
    }

    if (skipCuts && !vid.paused && cutRanges.length > 0) {
      const hit = cutRanges.find((r) => t >= r.start && t < r.end - 0.03);
      if (hit) {
        if (project && hit.end >= project.duration - 0.05) {
          vid.pause();
          blurVideoRef.current?.pause();
          onPlayStateChange(false);
          return;
        }
        vid.currentTime = hit.end + 0.01;
        if (blurVideoRef.current) blurVideoRef.current.currentTime = hit.end + 0.01;
        onTimeUpdate(hit.end + 0.01);
        return;
      }
    }
    onTimeUpdate(t);
  };

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;

    if (videoError) {
      setVideoError(null);
      vid.load();
    }

    if (vid.paused || vid.ended) {
      const mediaDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : project?.duration || 0;
      if (vid.ended || (mediaDur > 0 && vid.currentTime >= mediaDur - 0.1)) {
        vid.currentTime = 0;
        if (blurVideoRef.current) blurVideoRef.current.currentTime = 0;
        onTimeUpdate(0);
      }

      const playPromise = vid.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: DOMException) => {
          if (err?.name === 'AbortError') {
            onPlayStateChange(false);
            return;
          }
          setVideoError(`Playback blocked or unsupported format: ${err?.message || String(err)}`);
          onPlayStateChange(false);
        });
      }
      blurVideoRef.current?.play().catch(() => {});
    } else {
      vid.pause();
      blurVideoRef.current?.pause();
      onPlayStateChange(false);
    }
  };

  const seekBy = (delta: number) => {
    const vid = videoRef.current;
    if (!vid || !project) return;
    const next = Math.max(0, Math.min(project.duration, vid.currentTime + delta));
    vid.currentTime = next;
    if (blurVideoRef.current) blurVideoRef.current.currentTime = next;
    onTimeUpdate(next);
  };

  const activeCue = useMemo(() => {
    if (!subtitleStyle.enabled) return null;
    return subtitles.find((c) => currentTime >= c.start && currentTime <= c.end) || null;
  }, [subtitles, subtitleStyle.enabled, currentTime]);

  const cssFilter = useMemo(() => {
    const b = 1 + adjustments.brightness;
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
          accept="video/*,.mp4,.mov,.mkv,.webm,.avi,.m4v"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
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
              <div className="text-base font-medium text-white">
                {uploadProgress < 100
                  ? `Uploading video... ${uploadProgress}%`
                  : 'Preparing Chrome & Safari preview, waveform & thumbnails...'}
              </div>
              <div className="w-64 h-2 rounded-full bg-studio-bg overflow-hidden border border-studio-border">
                <div
                  style={{ width: `${Math.max(8, uploadProgress)}%` }}
                  className="h-full bg-cyan-400 transition-all duration-150"
                />
              </div>
              <div className="text-xs text-zinc-400">
                {uploadProgress < 100
                  ? 'Sending file to local FFmpeg backend'
                  : 'Normalizing codec & color profile for smooth browser playback'}
              </div>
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
      <div
        ref={stageRef}
        className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden"
      >
        <div
          style={{ width: `${frameDimensions.width}px`, height: `${frameDimensions.height}px` }}
          className="relative bg-black rounded-xl overflow-hidden shadow-2xl border border-studio-border flex items-center justify-center shrink-0"
        >
          {/* Blurred background preview for Blur reframe mode */}
          {adjustments.reframe_mode === 'blur' && adjustments.aspect_ratio !== 'original' && (
            <video
              ref={blurVideoRef}
              src={project.video_url}
              muted
              playsInline
              preload="auto"
              className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-60 pointer-events-none"
            />
          )}

          <video
            key={project.video_url}
            ref={videoRef}
            src={project.video_url}
            preload="auto"
            playsInline
            onTimeUpdate={handleTimeUpdate}
            onPlay={() => {
              setVideoError(null);
              blurVideoRef.current?.play().catch(() => {});
              onPlayStateChange(true);
            }}
            onPause={() => {
              blurVideoRef.current?.pause();
              onPlayStateChange(false);
            }}
            onEnded={() => {
              blurVideoRef.current?.pause();
              onPlayStateChange(false);
            }}
            onError={(e) => {
              // Automatically trigger one Chrome-safe preview rebuild if browser rejects initial stream
              if (!project.preview_transcoded && autoRebuiltForProjectRef.current !== project.project_id) {
                autoRebuiltForProjectRef.current = project.project_id;
                onRebuildPreview();
                return;
              }
              const mediaErr = e.currentTarget.error;
              const detail = mediaErr
                ? `MediaError code ${mediaErr.code}${mediaErr.message ? `: ${mediaErr.message}` : ''}`
                : 'Browser could not decode this video stream.';
              setVideoError(detail);
              onPlayStateChange(false);
            }}
            onClick={togglePlay}
            style={{ filter: cssFilter }}
            className={`relative z-10 w-full h-full cursor-pointer ${
              adjustments.reframe_mode === 'crop' && adjustments.aspect_ratio !== 'original'
                ? 'object-cover'
                : 'object-contain'
            }`}
          />

          {/* Centered Play Indicator when Paused */}
          {!isPlaying && !videoError && !rebuildingPreview && (
            <button
              onClick={togglePlay}
              aria-label="Play video"
              className="absolute z-20 w-14 h-14 rounded-full bg-black/55 hover:bg-black/75 border border-white/25 text-white flex items-center justify-center backdrop-blur-sm transition shadow-lg"
            >
              <Play className="w-6 h-6 fill-current ml-0.5" />
            </button>
          )}

          {/* Auto-Rebuilding Chrome Preview Spinner */}
          {rebuildingPreview && (
            <div className="absolute inset-0 z-30 bg-black/80 flex flex-col items-center justify-center p-6 text-center gap-2">
              <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
              <div className="text-sm font-medium text-white">Optimizing Preview for Chrome...</div>
              <div className="text-xs text-zinc-400 max-w-xs">
                Transcoding to standard H.264 + stereo AAC
              </div>
            </div>
          )}

          {/* Media Decode Error Overlay */}
          {videoError && !rebuildingPreview && (
            <div className="absolute inset-0 z-30 bg-black/85 flex flex-col items-center justify-center p-4 text-center gap-2.5 overflow-y-auto">
              <AlertTriangle className="w-8 h-8 text-amber-400 shrink-0" />
              <div className="text-sm font-medium text-white">Preview Playback Error</div>
              <div className="text-[11px] text-zinc-300 break-words max-w-full px-2">{videoError}</div>
              <div className="text-[10px] font-mono text-zinc-500 break-all max-w-full px-2">
                codec: {project.video_codec || '?'} / {project.audio_codec || 'none'} · transcoded:{' '}
                {String(Boolean(project.preview_transcoded))}
                {project.preview_note ? ` · ${project.preview_note}` : ''}
              </div>
              <button
                onClick={() => {
                  setVideoError(null);
                  onRebuildPreview();
                }}
                className="px-3 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Rebuild Chrome Preview
              </button>
            </div>
          )}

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
