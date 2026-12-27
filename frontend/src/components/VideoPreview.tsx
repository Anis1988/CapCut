import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Crosshair,
  Eraser,
  FastForward,
  FolderOpen,
  Gauge,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  MoveRight,
  Pause,
  Pipette,
  Play,
  RefreshCw,
  Repeat,
  Rewind,
  Scissors,
  SkipBack,
  Sparkles,
  UploadCloud,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  ClipSequenceItem,
  evaluateZoomAtTime,
  PipOverlayItem,
  ProductTagOverlay,
  SpeedRampSegment,
  WhiteBalanceSettings,
  ZoomCue,
} from '../api/studioExtras';
import {
  AudioSettings,
  NormPoint,
  ProjectMetadata,
  ReframeKeyframe,
  RemovalRegion,
  RemovalTool,
  StudioEffectItem,
  SubtitleCue,
  SubtitleStyle,
  TimeRange,
  VideoAdjustments,
} from '../types/editor';
import {
  computeSequenceLayout,
  resolveSequencedPlaybackStep,
  sequenceTimeToSource,
  sourceToSequenceTime,
} from '../utils/clipSequence';
import { formatTime } from '../utils/time';
import { LiveFxCanvas } from './LiveFxCanvas';

const IMAGE_EXT_RE = /\.(jpe?g|png|heic|heif|webp|gif|bmp|tiff?|avif)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm|m4v|avi|mpg|mpeg|3gp)$/i;

function isPhotoFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  return IMAGE_EXT_RE.test(file.name);
}

function isVideoFile(file: File): boolean {
  if (file.type.startsWith('video/')) return true;
  return VIDEO_EXT_RE.test(file.name);
}

interface VideoPreviewProps {
  project: ProjectMetadata | null;
  uploading: boolean;
  uploadProgress: number;
  rebuildingPreview: boolean;
  pendingTemplateName?: string | null;
  currentTime: number;
  isPlaying: boolean;
  loopPlayback: boolean;
  loopRange: TimeRange | null;
  skipCuts: boolean;
  showSafeZone: boolean;
  cutRanges: TimeRange[];
  clipSequence: ClipSequenceItem[];
  activeSequenceIndex: number;
  tempSkipRange: TimeRange | null;
  subtitles: SubtitleCue[];
  subtitleStyle: SubtitleStyle;
  adjustments: VideoAdjustments;
  audio: AudioSettings;
  studioEffects: StudioEffectItem[];
  speedRamps: SpeedRampSegment[];
  zoomCues: ZoomCue[];
  zoomPickMode: boolean;
  whiteBalance: WhiteBalanceSettings;
  wbPickMode: boolean;
  productTags: ProductTagOverlay[];
  pipOverlays: PipOverlayItem[];
  reframeKeyframes: ReframeKeyframe[];
  eraseDrawMode: boolean;
  eraseTool: RemovalTool;
  eraseBrushSize: number;
  removalRegions: RemovalRegion[];
  removalPreviewUrl: string | null;
  onChangeActiveSequenceIndex: (index: number) => void;
  onAddRemovalRegion: (points: NormPoint[]) => void;
  onClearRemovalPreview: () => void;
  onClearTempSkipRange: () => void;
  onClearPendingTemplate?: () => void;
  onRestartFromStart?: () => void;
  onExitEraseDrawMode: () => void;
  onPickZoomPoint: (pt: NormPoint) => void;
  onExitZoomPickMode: () => void;
  onPickWhiteBalance: (wb: WhiteBalanceSettings) => void;
  onExitWbPickMode: () => void;
  onUploadFile: (file: File) => void;
  onStitchFiles: (files: File[], mode?: 'full' | 'montage') => void;
  onOpenStitchModal: (mode?: 'full' | 'montage') => void;
  onOpenTemplatesModal: () => void;
  onRebuildPreview: () => void;
  onTimeUpdate: (time: number) => void;
  onPlayStateChange: (playing: boolean) => void;
  onToggleLoopPlayback: () => void;
  onToggleRangeLoop: () => void;
  onToggleSkipCuts: () => void;
  onSplitAtPlayhead: () => void;
  videoRef: React.RefObject<HTMLVideoElement>;
}

function interpolateReframe(keyframes: ReframeKeyframe[], t: number): { x: number; y: number } {
  if (keyframes.length === 0) return { x: 0.5, y: 0.5 };
  if (t <= keyframes[0].t) return { x: keyframes[0].x, y: keyframes[0].y };
  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = keyframes[i];
    const b = keyframes[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = Math.max(0.01, b.t - a.t);
      const ratio = (t - a.t) / span;
      return {
        x: a.x + (b.x - a.x) * ratio,
        y: a.y + (b.y - a.y) * ratio,
      };
    }
  }
  const last = keyframes[keyframes.length - 1];
  return { x: last.x, y: last.y };
}

function tagThemeClasses(theme: ProductTagOverlay['theme']): { box: string; accent: string; title: string; sub: string } {
  if (theme === 'rose') {
    return {
      box: 'bg-[#2d101e]/85 border-pink-400/80',
      accent: 'bg-pink-400',
      title: 'text-white',
      sub: 'text-pink-200',
    };
  }
  if (theme === 'cream') {
    return {
      box: 'bg-[#faf6f0]/92 border-[#d6c4ae]',
      accent: 'bg-[#b47856]',
      title: 'text-stone-900',
      sub: 'text-stone-600',
    };
  }
  if (theme === 'dark') {
    return {
      box: 'bg-zinc-950/92 border-zinc-700',
      accent: 'bg-cyan-400',
      title: 'text-white',
      sub: 'text-zinc-300',
    };
  }
  return {
    box: 'bg-zinc-900/80 border-white/50 backdrop-blur-md',
    accent: 'bg-fuchsia-400',
    title: 'text-white',
    sub: 'text-zinc-200',
  };
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({
  project,
  uploading,
  uploadProgress,
  rebuildingPreview,
  pendingTemplateName,
  currentTime,
  isPlaying,
  loopPlayback,
  loopRange,
  skipCuts,
  showSafeZone,
  cutRanges,
  clipSequence,
  activeSequenceIndex,
  tempSkipRange,
  subtitles,
  subtitleStyle,
  adjustments,
  audio,
  studioEffects,
  speedRamps,
  zoomCues,
  zoomPickMode,
  whiteBalance,
  wbPickMode,
  productTags,
  pipOverlays,
  reframeKeyframes,
  eraseDrawMode,
  eraseTool,
  eraseBrushSize,
  removalRegions,
  removalPreviewUrl,
  onChangeActiveSequenceIndex,
  onAddRemovalRegion,
  onClearRemovalPreview,
  onClearTempSkipRange,
  onClearPendingTemplate,
  onRestartFromStart,
  onExitEraseDrawMode,
  onPickZoomPoint,
  onExitZoomPickMode,
  onPickWhiteBalance,
  onExitWbPickMode,
  onUploadFile,
  onStitchFiles,
  onOpenStitchModal,
  onOpenTemplatesModal,
  onRebuildPreview,
  onTimeUpdate,
  onPlayStateChange,
  onToggleLoopPlayback,
  onToggleRangeLoop,
  onToggleSkipCuts,
  onSplitAtPlayhead,
  videoRef,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const blurVideoRef = useRef<HTMLVideoElement>(null);
  const autoRebuiltForProjectRef = useRef<string | null>(null);
  const activeSeqIdxRef = useRef(activeSequenceIndex);
  activeSeqIdxRef.current = activeSequenceIndex;

  const seqSeekLockRef = useRef<{ target: number; until: number } | null>(null);

  const [dragOver, setDragOver] = useState(false);
  const [montageDragOver, setMontageDragOver] = useState(false);
  const [stitchDragOver, setStitchDragOver] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [photoDropTip, setPhotoDropTip] = useState<{
    filename: string;
    isPhoto: boolean;
  } | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [isDrawing, setIsDrawing] = useState(false);
  const [draftPoints, setDraftPoints] = useState<NormPoint[]>([]);

  const hasCustomSequence = clipSequence.length > 0;
  const effectiveNativeLoop = loopPlayback && !loopRange && !hasCustomSequence;

  const seqTotalDuration = useMemo(() => {
    if (!hasCustomSequence) return project?.duration || 0;
    return computeSequenceLayout(clipSequence).totalDuration;
  }, [hasCustomSequence, clipSequence, project?.duration]);

  const displayCurrentTime = useMemo(() => {
    if (!hasCustomSequence) return currentTime;
    return sourceToSequenceTime(clipSequence, activeSequenceIndex, currentTime);
  }, [hasCustomSequence, clipSequence, activeSequenceIndex, currentTime]);

  const activeSequenceClip = useMemo(() => {
    if (!hasCustomSequence) return null;
    const idx = Math.max(0, Math.min(clipSequence.length - 1, activeSequenceIndex));
    return clipSequence[idx] || null;
  }, [hasCustomSequence, clipSequence, activeSequenceIndex]);

  const activeSpeedRamp = useMemo(() => {
    return (
      speedRamps.find(
        (r) => r.enabled && r.end > r.start + 0.05 && currentTime >= r.start && currentTime <= r.end,
      ) || null
    );
  }, [speedRamps, currentTime]);

  const activeZoom = useMemo(() => evaluateZoomAtTime(zoomCues, currentTime), [zoomCues, currentTime]);

  const activeProductTags = useMemo(() => {
    return productTags.filter(
      (t) =>
        t.enabled &&
        t.end > t.start + 0.05 &&
        currentTime >= t.start &&
        currentTime <= t.end &&
        (t.brand.trim() || t.product.trim() || t.shade.trim()),
    );
  }, [productTags, currentTime]);

  const activePipOverlays = useMemo(() => {
    return pipOverlays.filter(
      (p) => p.enabled && p.end > p.start + 0.05 && currentTime >= p.start && currentTime <= p.end,
    );
  }, [pipOverlays, currentTime]);

  const wbActive = Math.abs(whiteBalance.temperature) > 0.005 || Math.abs(whiteBalance.tint) > 0.005;
  const wbMatrix = useMemo(() => {
    const t = Math.max(-1, Math.min(1, whiteBalance.temperature));
    const ti = Math.max(-1, Math.min(1, whiteBalance.tint));
    const rGain = 1 + Math.max(-0.35, Math.min(0.35, t * 0.22 + ti * 0.08));
    const gGain = 1 + Math.max(-0.35, Math.min(0.35, -ti * 0.18));
    const bGain = 1 + Math.max(-0.35, Math.min(0.35, -t * 0.22 + ti * 0.08));
    return `${rGain.toFixed(3)} 0 0 0 0 0 ${gGain.toFixed(3)} 0 0 0 0 0 ${bGain.toFixed(3)} 0 0 0 0 0 1 0`;
  }, [whiteBalance]);

  useEffect(() => {
    setVideoError(null);
  }, [project?.video_url]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({
        width: Math.max(0, rect.width - 32),
        height: Math.max(0, rect.height - 32),
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project]);

  const frameDimensions = useMemo(() => {
    if (!project) return { width: 640, height: 360 };
    let ratio = project.width / Math.max(1, project.height);
    if (adjustments.aspect_ratio === '16:9') ratio = 16 / 9;
    else if (adjustments.aspect_ratio === '9:16') ratio = 9 / 16;
    else if (adjustments.aspect_ratio === '1:1') ratio = 1;
    else if (adjustments.aspect_ratio === '4:5') ratio = 4 / 5;

    const maxW = stageSize.width > 80 ? stageSize.width : 640;
    const maxH = stageSize.height > 80 ? stageSize.height : 360;
    let width = maxW;
    let height = Math.round(width / ratio);
    if (height > maxH) {
      height = Math.round(maxH);
      width = Math.round(height * ratio);
    }
    return { width: Math.max(120, width), height: Math.max(120, height) };
  }, [project, stageSize, adjustments.aspect_ratio]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    const rampSpeed = activeSpeedRamp ? activeSpeedRamp.speed : 1.0;
    const effRate = Math.max(0.25, Math.min(8.0, adjustments.speed * rampSpeed));
    const rampMuted = Boolean(activeSpeedRamp?.mute_audio);
    try {
      vid.playbackRate = effRate;
    } catch {
      vid.playbackRate = Math.max(0.25, Math.min(4.0, effRate));
    }
    vid.volume = muted || rampMuted ? 0 : Math.min(1, Math.max(0, audio.volume));
    vid.loop = effectiveNativeLoop;
    if (blurVideoRef.current) {
      blurVideoRef.current.playbackRate = vid.playbackRate;
      blurVideoRef.current.loop = effectiveNativeLoop;
    }
  }, [adjustments.speed, audio.volume, activeSpeedRamp, effectiveNativeLoop, muted, videoRef, project]);

  const jumpVideoTo = (targetTime: number, nextSeqIdx?: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    if (typeof nextSeqIdx === 'number') {
      activeSeqIdxRef.current = nextSeqIdx;
      onChangeActiveSequenceIndex(nextSeqIdx);
    }
    seqSeekLockRef.current = { target: targetTime, until: performance.now() + 500 };
    vid.currentTime = targetTime;
    if (blurVideoRef.current) blurVideoRef.current.currentTime = targetTime;
    onTimeUpdate(targetTime);
  };

  const evaluatePlaybackTick = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.seeking) return;

    const t = vid.currentTime;
    const lock = seqSeekLockRef.current;
    if (lock) {
      if (Math.abs(t - lock.target) <= 0.45) {
        seqSeekLockRef.current = null;
      } else if (performance.now() < lock.until) {
        return;
      } else {
        seqSeekLockRef.current = null;
      }
    }

    if (blurVideoRef.current && Math.abs(blurVideoRef.current.currentTime - t) > 0.25) {
      blurVideoRef.current.currentTime = t;
    }

    if (loopRange && loopRange.end > loopRange.start + 0.05 && !vid.paused) {
      if (hasCustomSequence) {
        const curSeq = sourceToSequenceTime(clipSequence, activeSeqIdxRef.current, t);
        if (curSeq >= loopRange.end - 0.02 || curSeq < loopRange.start - 0.05) {
          const hit = sequenceTimeToSource(clipSequence, loopRange.start);
          if (hit) {
            jumpVideoTo(hit.sourceTime, hit.index);
            return;
          }
        }
      } else if (t >= loopRange.end - 0.02 || t < loopRange.start - 0.05) {
        jumpVideoTo(loopRange.start);
        return;
      }
    }

    if (tempSkipRange && !vid.paused) {
      if (t >= tempSkipRange.start && t < tempSkipRange.end - 0.03) {
        if (project && tempSkipRange.end >= project.duration - 0.05) {
          if (loopPlayback) {
            jumpVideoTo(0);
            return;
          }
          vid.pause();
          blurVideoRef.current?.pause();
          onPlayStateChange(false);
          onClearTempSkipRange();
          return;
        }
        jumpVideoTo(tempSkipRange.end + 0.01);
        return;
      }
      if (t > tempSkipRange.end + 2.2) {
        onClearTempSkipRange();
      }
    }

    if (hasCustomSequence && !vid.paused && !tempSkipRange) {
      const step = resolveSequencedPlaybackStep(
        clipSequence,
        activeSeqIdxRef.current,
        t,
        cutRanges,
        skipCuts,
        loopPlayback,
      );
      if (step.action === 'seek') {
        jumpVideoTo(step.targetTime, step.nextIndex);
        return;
      }
      if (step.action === 'pause') {
        vid.pause();
        blurVideoRef.current?.pause();
        onPlayStateChange(false);
        return;
      }
      onTimeUpdate(t);
      return;
    }

    if (skipCuts && !vid.paused && cutRanges.length > 0) {
      const hit = cutRanges.find((r) => t >= r.start && t < r.end - 0.03);
      if (hit) {
        if (project && hit.end >= project.duration - 0.05) {
          if (loopPlayback) {
            jumpVideoTo(0);
            return;
          }
          vid.pause();
          blurVideoRef.current?.pause();
          onPlayStateChange(false);
          return;
        }
        jumpVideoTo(hit.end + 0.01);
        return;
      }
    }

    onTimeUpdate(t);
  };

  const evaluateTickRef = useRef(evaluatePlaybackTick);
  evaluateTickRef.current = evaluatePlaybackTick;

  useEffect(() => {
    if (!isPlaying || !hasCustomSequence) return;
    const id = window.setInterval(() => {
      evaluateTickRef.current();
    }, 40);
    return () => window.clearInterval(id);
  }, [isPlaying, hasCustomSequence]);

  const restartFromBeginning = () => {
    const vid = videoRef.current;
    if (!vid || !project) return;
    if (removalPreviewUrl) onClearRemovalPreview();
    if (tempSkipRange) onClearTempSkipRange();
    if (videoError) {
      setVideoError(null);
      vid.load();
    }
    onRestartFromStart?.();
    if (hasCustomSequence && clipSequence.length > 0) {
      jumpVideoTo(clipSequence[0].source_start, 0);
    } else {
      jumpVideoTo(0);
    }
    const playPromise = vid.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: DOMException) => {
        if (err?.name === 'AbortError') {
          onPlayStateChange(false);
          return;
        }
        setVideoError(err?.message || 'Browser could not play this video stream.');
        onPlayStateChange(false);
      });
    }
  };

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (removalPreviewUrl) onClearRemovalPreview();

    if (videoError) {
      setVideoError(null);
      vid.load();
    }

    if (vid.paused || vid.ended) {
      if (loopRange && loopRange.end > loopRange.start + 0.05) {
        if (hasCustomSequence) {
          const curSeq = sourceToSequenceTime(clipSequence, activeSeqIdxRef.current, vid.currentTime);
          if (curSeq < loopRange.start || curSeq >= loopRange.end - 0.05) {
            const hit = sequenceTimeToSource(clipSequence, loopRange.start);
            if (hit) jumpVideoTo(hit.sourceTime, hit.index);
          }
        } else if (vid.currentTime < loopRange.start || vid.currentTime >= loopRange.end - 0.05) {
          jumpVideoTo(loopRange.start);
        }
      } else if (hasCustomSequence) {
        const idx = Math.max(0, Math.min(clipSequence.length - 1, activeSeqIdxRef.current));
        const currSeg = clipSequence[idx];
        const atEndOfSequence =
          vid.ended || (idx === clipSequence.length - 1 && vid.currentTime >= currSeg.source_end - 0.08);
        if (atEndOfSequence) {
          jumpVideoTo(clipSequence[0].source_start, 0);
        } else if (
          vid.currentTime < currSeg.source_start - 0.05 ||
          vid.currentTime >= currSeg.source_end - 0.05
        ) {
          const matchIdx = clipSequence.findIndex(
            (c) => vid.currentTime >= c.source_start - 0.03 && vid.currentTime < c.source_end - 0.05,
          );
          if (matchIdx !== -1) {
            activeSeqIdxRef.current = matchIdx;
            onChangeActiveSequenceIndex(matchIdx);
          } else {
            jumpVideoTo(currSeg.source_start, idx);
          }
        }
      } else {
        const mediaDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : project?.duration || 0;
        if (vid.ended || (mediaDur > 0 && vid.currentTime >= mediaDur - 0.1)) {
          jumpVideoTo(0);
        }
      }

      const playPromise = vid.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: DOMException) => {
          if (err?.name === 'AbortError') {
            onPlayStateChange(false);
            return;
          }
          setVideoError(err?.message || 'Browser could not play this video stream.');
          onPlayStateChange(false);
        });
      }
    } else {
      vid.pause();
      blurVideoRef.current?.pause();
      onPlayStateChange(false);
      if (tempSkipRange) onClearTempSkipRange();
    }
  };

  const seekBy = (delta: number) => {
    const vid = videoRef.current;
    if (!vid || !project) return;
    if (hasCustomSequence) {
      const curSeq = sourceToSequenceTime(clipSequence, activeSeqIdxRef.current, vid.currentTime);
      const nextSeq = Math.max(0, Math.min(seqTotalDuration, curSeq + delta));
      const hit = sequenceTimeToSource(clipSequence, nextSeq);
      if (hit) {
        jumpVideoTo(hit.sourceTime, hit.index);
        return;
      }
    }
    const next = Math.max(0, Math.min(project.duration, vid.currentTime + delta));
    jumpVideoTo(next);
  };

  const activeCue = useMemo(() => {
    if (!subtitleStyle.enabled) return null;
    if (skipCuts && cutRanges.some((r) => currentTime >= r.start && currentTime <= r.end)) {
      return null;
    }
    return subtitles.find((c) => currentTime >= c.start && currentTime <= c.end) || null;
  }, [subtitles, subtitleStyle.enabled, currentTime, skipCuts, cutRanges]);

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
    const wbPart = wbActive ? ' url(#capcut-wb-filter)' : '';
    return `brightness(${b.toFixed(2)}) contrast(${c.toFixed(2)}) saturate(${s.toFixed(2)})${extra}${wbPart}`;
  }, [adjustments, wbActive]);

  const smartObjectPosition = useMemo(() => {
    if (
      adjustments.reframe_mode !== 'smart' ||
      adjustments.aspect_ratio === 'original' ||
      reframeKeyframes.length === 0
    ) {
      return '50% 50%';
    }
    const pos = interpolateReframe(reframeKeyframes, currentTime);
    const px = Math.max(0, Math.min(100, Math.round(((pos.x - 0.15) / 0.7) * 100)));
    const py = Math.max(0, Math.min(100, Math.round(((pos.y - 0.15) / 0.7) * 100)));
    return `${px}% ${py}%`;
  }, [adjustments.reframe_mode, adjustments.aspect_ratio, reframeKeyframes, currentTime]);

  const getNormPoint = (clientX: number, clientY: number): NormPoint | null => {
    const el = frameRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Number(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)).toFixed(4)),
      y: Number(Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)).toFixed(4)),
    };
  };

  const handleDrawPointerDown = (e: React.PointerEvent) => {
    if (!eraseDrawMode) return;
    e.preventDefault();
    e.stopPropagation();
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
    if (removalPreviewUrl) onClearRemovalPreview();
    const pt = getNormPoint(e.clientX, e.clientY);
    if (!pt) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setIsDrawing(true);
    setDraftPoints([pt]);
  };

  const handleDrawPointerMove = (e: React.PointerEvent) => {
    if (!isDrawing) return;
    const pt = getNormPoint(e.clientX, e.clientY);
    if (!pt) return;
    setDraftPoints((prev) => {
      if (eraseTool === 'box' && prev.length >= 1) {
        return [prev[0], pt];
      }
      const last = prev[prev.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.008) {
        return prev;
      }
      return [...prev, pt];
    });
  };

  const handleDrawPointerUp = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    if (draftPoints.length >= 2) {
      onAddRemovalRegion(draftPoints);
    }
    setDraftPoints([]);
  };

  const handleZoomPickClick = (e: React.MouseEvent) => {
    if (!zoomPickMode) return;
    e.preventDefault();
    e.stopPropagation();
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
    const pt = getNormPoint(e.clientX, e.clientY);
    if (pt) onPickZoomPoint(pt);
  };

  const handleWbPickClick = (e: React.MouseEvent) => {
    if (!wbPickMode) return;
    e.preventDefault();
    e.stopPropagation();
    const vid = videoRef.current;
    const pt = getNormPoint(e.clientX, e.clientY);
    if (!vid || !pt || vid.videoWidth <= 0 || vid.videoHeight <= 0) return;

    try {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(vid, 0, 0, 64, 64);
      const sx = Math.max(0, Math.min(63, Math.round(pt.x * 63)));
      const sy = Math.max(0, Math.min(63, Math.round(pt.y * 63)));
      const data = ctx.getImageData(Math.max(0, sx - 1), Math.max(0, sy - 1), 3, 3).data;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      const count = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        rSum += data[i];
        gSum += data[i + 1];
        bSum += data[i + 2];
      }
      const r = rSum / count;
      const g = gSum / count;
      const b = bSum / count;
      const avg = Math.max(30, (r + g + b) / 3);
      const temp = Math.max(-1, Math.min(1, Number((((b - r) / avg) * 1.45).toFixed(2))));
      const tint = Math.max(-1, Math.min(1, Number((((g - (r + b) / 2) / avg) * 1.85).toFixed(2))));
      onPickWhiteBalance({ temperature: temp, tint });
    } catch {
      onExitWbPickMode();
    }
  };

  const activeRegionsAtTime = useMemo(() => {
    return removalRegions.filter(
      (r) =>
        r.enabled &&
        r.points.length >= 2 &&
        (r.end <= r.start || (currentTime >= r.start - 0.05 && currentTime <= r.end + 0.05)),
    );
  }, [removalRegions, currentTime]);

  const handleIncomingFiles = (files: File[], preferredMultiMode: 'full' | 'montage' = 'full') => {
    if (files.length === 0) {
      setPhotoDropTip({ filename: 'Apple Photos item', isPhoto: true });
      return;
    }
    const videoFiles = files.filter((f) => isVideoFile(f) && !isPhotoFile(f));
    const photoFiles = files.filter((f) => isPhotoFile(f));

    if (videoFiles.length === 0) {
      const sample = photoFiles[0] || files[0];
      setPhotoDropTip({
        filename: sample.name || 'image.jpeg',
        isPhoto: photoFiles.length > 0,
      });
      return;
    }

    setPhotoDropTip(null);
    if (videoFiles.length >= 2 || preferredMultiMode === 'montage') {
      onStitchFiles(videoFiles, preferredMultiMode);
    } else {
      onUploadFile(videoFiles[0]);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    handleIncomingFiles(files, 'full');
  };

  const isVerticalFrame = frameDimensions.height > frameDimensions.width;

  if (!project) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-studio-bg overflow-y-auto">
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (files.length > 0) handleIncomingFiles(files, 'full');
            e.target.value = '';
          }}
        />

        <div className="w-full max-w-2xl space-y-4">
          {pendingTemplateName && (
            <div className="px-4 py-2.5 rounded-xl bg-fuchsia-500/15 border border-fuchsia-400/45 flex items-center justify-between gap-2 text-xs text-fuchsia-100">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-fuchsia-300 shrink-0" />
                <span className="truncate">
                  Template selected: <strong>{pendingTemplateName}</strong> — upload or stitch clips below to apply automatically.
                </span>
              </div>
              {onClearPendingTemplate && (
                <button
                  onClick={onClearPendingTemplate}
                  className="text-fuchsia-300 hover:text-white p-0.5 shrink-0"
                  title="Clear selected template"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          {photoDropTip && (
            <div className="w-full p-3.5 rounded-xl bg-amber-500/10 border border-amber-400/50 text-left space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                  <ImageIcon className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    {photoDropTip.isPhoto
                      ? `That's a photo, not a video (${photoDropTip.filename})`
                      : `Unsupported file (${photoDropTip.filename})`}
                  </span>
                </div>
                <button
                  onClick={() => setPhotoDropTip(null)}
                  aria-label="Dismiss tip"
                  className="text-amber-300/80 hover:text-white p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11px] text-zinc-200 leading-relaxed">
                Dragging a clip straight from <strong>Apple Photos</strong> sends its cover photo (<code>.jpeg</code>) instead of the real video.
              </p>
              <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 text-[11px] font-semibold flex items-center gap-1.5 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Browse Photos → Videos
                </button>
                <span className="text-[10px] text-zinc-400">
                  Or drag the video to Desktop first, then drop the <code>.MOV</code> here.
                </span>
              </div>
            </div>
          )}

          {/* 1. Primary Normal Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => !uploading && fileInputRef.current?.click()}
            className={`w-full rounded-2xl border-2 border-dashed p-8 text-center cursor-pointer transition ${
              dragOver
                ? 'border-cyan-400 bg-cyan-400/10'
                : 'border-studio-border bg-studio-panel/85 hover:border-cyan-400/50'
            }`}
          >
            {uploading ? (
              <div className="flex flex-col items-center gap-3 py-4">
                <Loader2 className="w-10 h-10 text-cyan-400 animate-spin" />
                <div className="text-base font-medium text-white">
                  {uploadProgress < 100
                    ? `Uploading video... ${uploadProgress}%`
                    : 'Preparing Chrome & Safari preview, waveform & thumbnails...'}
                </div>
                <div className="w-64 h-2 rounded-full bg-studio-bg overflow-hidden border border-studio-border">
                  <div
                    style={{ width: `${Math.max(4, uploadProgress)}%` }}
                    className="h-full bg-cyan-400 transition-all duration-150"
                  />
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3">
                <div className="w-14 h-14 rounded-2xl bg-cyan-400/10 border border-cyan-400/35 flex items-center justify-center text-cyan-400">
                  <UploadCloud className="w-7 h-7" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-white">
                    Drop a Video Here — or Click to Browse
                  </h2>
                  <p className="text-xs text-zinc-400 mt-1">
                    MP4, MOV, MKV, WebM · 100% local &amp; watermark-free on Apple Silicon
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* 2. Clean 3-Card Mode Selector (1-Sec Video, Multi-Clip Stitcher, CapCut Templates) */}
          {!uploading && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Featured: 1-Sec Product Video */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setMontageDragOver(true);
                }}
                onDragLeave={() => setMontageDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setMontageDragOver(false);
                  handleIncomingFiles(Array.from(e.dataTransfer.files || []), 'montage');
                }}
                onClick={() => onOpenStitchModal('montage')}
                className={`p-4 rounded-2xl border text-left cursor-pointer transition flex flex-col justify-between gap-3 ${
                  montageDragOver
                    ? 'border-amber-400 bg-amber-400/15 ring-2 ring-amber-400/40'
                    : 'border-amber-400/45 bg-gradient-to-br from-amber-500/10 via-studio-panel to-studio-panel hover:border-amber-400 hover:bg-amber-500/15'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-9 h-9 rounded-xl bg-amber-400/15 border border-amber-400/40 flex items-center justify-center text-amber-300">
                      <Zap className="w-4 h-4" />
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-amber-400 text-zinc-950 text-[10px] font-bold">
                      10 clips → 10s
                    </span>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-white">1-Sec Product Video</div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed mt-1">
                      Drop multiple 3s–5s product clips &amp; auto-trim every clip to its clearest 1-second shot.
                    </p>
                  </div>
                </div>
                <div className="text-[11px] font-semibold text-amber-300">
                  Select or Drop Clips →
                </div>
              </div>

              {/* Multi-Clip Stitcher */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setStitchDragOver(true);
                }}
                onDragLeave={() => setStitchDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setStitchDragOver(false);
                  handleIncomingFiles(Array.from(e.dataTransfer.files || []), 'full');
                }}
                onClick={() => onOpenStitchModal('full')}
                className={`p-4 rounded-2xl border text-left cursor-pointer transition flex flex-col justify-between gap-3 ${
                  stitchDragOver
                    ? 'border-cyan-400 bg-cyan-400/15 ring-2 ring-cyan-400/40'
                    : 'border-cyan-400/35 bg-gradient-to-br from-cyan-500/10 via-studio-panel to-studio-panel hover:border-cyan-400 hover:bg-cyan-500/15'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-9 h-9 rounded-xl bg-cyan-400/15 border border-cyan-400/35 flex items-center justify-center text-cyan-300">
                      <Layers className="w-4 h-4" />
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-cyan-400/15 border border-cyan-400/35 text-cyan-200 text-[10px] font-semibold">
                      Full Length
                    </span>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-white">Multi-Clip Stitcher</div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed mt-1">
                      Combine full iPhone clips in order with smooth dissolves, slides, or wipes.
                    </p>
                  </div>
                </div>
                <div className="text-[11px] font-semibold text-cyan-300">
                  Open Stitcher →
                </div>
              </div>

              {/* CapCut Top 10 Templates */}
              <div
                onClick={onOpenTemplatesModal}
                className="p-4 rounded-2xl border border-fuchsia-400/35 bg-gradient-to-br from-fuchsia-500/10 via-studio-panel to-studio-panel hover:border-fuchsia-400 hover:bg-fuchsia-500/15 text-left cursor-pointer transition flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-9 h-9 rounded-xl bg-fuchsia-400/15 border border-fuchsia-400/35 flex items-center justify-center text-fuchsia-300">
                      <LayoutGrid className="w-4 h-4" />
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-fuchsia-400/15 border border-fuchsia-400/35 text-fuchsia-200 text-[10px] font-semibold">
                      Top 10
                    </span>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-white">CapCut Templates</div>
                    <p className="text-[11px] text-zinc-400 leading-relaxed mt-1">
                      Pick from the 10 most-used viral styles — Beat Sync, Product, GRWM, Film &amp; VHS.
                    </p>
                  </div>
                </div>
                <div className="text-[11px] font-semibold text-fuchsia-300">
                  Browse 10 Templates →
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
      <svg className="hidden" aria-hidden="true">
        <defs>
          <filter id="capcut-wb-filter" colorInterpolationFilters="sRGB">
            <feColorMatrix type="matrix" values={wbMatrix} />
          </filter>
        </defs>
      </svg>

      <div
        ref={stageRef}
        className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden relative"
      >
        {wbPickMode && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-full bg-amber-400 text-zinc-950 text-xs font-semibold shadow-lg flex items-center gap-2">
            <Pipette className="w-3.5 h-3.5" />
            <span>Click any white or neutral area (wall, paper, shirt) to neutralize lighting</span>
            <button
              onClick={onExitWbPickMode}
              className="ml-1 px-1.5 py-0.5 rounded bg-black/20 hover:bg-black/35 text-[10px] flex items-center gap-0.5"
            >
              <X className="w-3 h-3" /> Done
            </button>
          </div>
        )}

        {!wbPickMode && zoomPickMode && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-full bg-cyan-400 text-zinc-950 text-xs font-semibold shadow-lg flex items-center gap-2">
            <Crosshair className="w-3.5 h-3.5" />
            <span>Click eyes, lips, or any detail on the video to set Close-Up Zoom</span>
            <button
              onClick={onExitZoomPickMode}
              className="ml-1 px-1.5 py-0.5 rounded bg-black/20 hover:bg-black/35 text-[10px] flex items-center gap-0.5"
            >
              <X className="w-3 h-3" /> Done
            </button>
          </div>
        )}

        {!wbPickMode && !zoomPickMode && loopRange && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1 rounded-full bg-amber-400/95 text-zinc-950 text-[11px] font-semibold shadow-lg flex items-center gap-2">
            <span>
              A-B Loop: {formatTime(loopRange.start, true)} → {formatTime(loopRange.end, true)}
            </span>
            <button
              onClick={onToggleRangeLoop}
              className="px-1.5 py-0.5 rounded bg-black/20 hover:bg-black/35 text-[10px]"
            >
              Stop
            </button>
          </div>
        )}

        {!wbPickMode && !zoomPickMode && !loopRange && tempSkipRange && isPlaying && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1 rounded-full bg-cyan-500/90 text-zinc-950 text-[11px] font-semibold shadow-lg">
            Testing cut transition ({formatTime(tempSkipRange.start, true)} → {formatTime(tempSkipRange.end, true)})
          </div>
        )}

        {!wbPickMode && !zoomPickMode && eraseDrawMode && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-full bg-rose-500 text-white text-xs font-semibold shadow-lg flex items-center gap-2">
            <Eraser className="w-3.5 h-3.5" />
            <span>
              Draw Mode ({eraseTool === 'lasso' ? 'Circle around object' : eraseTool === 'brush' ? 'Brush over object' : 'Drag box'})
            </span>
            <button
              onClick={onExitEraseDrawMode}
              className="ml-1 px-1.5 py-0.5 rounded bg-black/25 hover:bg-black/40 text-[10px] flex items-center gap-0.5"
            >
              <X className="w-3 h-3" /> Done
            </button>
          </div>
        )}

        <div
          ref={frameRef}
          style={{ width: `${frameDimensions.width}px`, height: `${frameDimensions.height}px` }}
          className={`relative bg-black rounded-xl overflow-hidden shadow-2xl border flex items-center justify-center shrink-0 ${
            wbPickMode
              ? 'border-amber-400 ring-2 ring-amber-400/50'
              : zoomPickMode
              ? 'border-cyan-400 ring-2 ring-cyan-400/50'
              : eraseDrawMode
              ? 'border-rose-500 ring-2 ring-rose-500/40'
              : 'border-studio-border'
          }`}
        >
          {/* Zoomable Video + Live FX Layer */}
          <div
            style={{
              transform: activeZoom.scale > 1.005 ? `scale(${activeZoom.scale.toFixed(4)})` : undefined,
              transformOrigin: `${(activeZoom.x * 100).toFixed(2)}% ${(activeZoom.y * 100).toFixed(2)}%`,
            }}
            className="relative w-full h-full flex items-center justify-center will-change-transform"
          >
            {adjustments.reframe_mode === 'blur' && adjustments.aspect_ratio !== 'original' && (
              <video
                ref={blurVideoRef}
                src={project.video_url}
                muted
                loop={effectiveNativeLoop}
                playsInline
                preload="auto"
                className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-60 pointer-events-none"
              />
            )}

            <video
              key={project.video_url}
              ref={videoRef}
              src={project.video_url}
              loop={effectiveNativeLoop}
              preload="auto"
              playsInline
              onTimeUpdate={evaluatePlaybackTick}
              onSeeked={() => {
                const vid = videoRef.current;
                if (!vid) return;
                const lock = seqSeekLockRef.current;
                if (lock && Math.abs(vid.currentTime - lock.target) <= 0.45) {
                  seqSeekLockRef.current = null;
                }
              }}
              onPlay={() => {
                onPlayStateChange(true);
                blurVideoRef.current?.play().catch(() => {});
              }}
              onPause={() => {
                blurVideoRef.current?.pause();
                onPlayStateChange(false);
              }}
              onEnded={() => {
                if (loopRange && loopRange.end > loopRange.start + 0.05) {
                  const vid = videoRef.current;
                  if (hasCustomSequence) {
                    const hit = sequenceTimeToSource(clipSequence, loopRange.start);
                    if (hit && vid) {
                      jumpVideoTo(hit.sourceTime, hit.index);
                      vid.play().catch(() => {});
                      blurVideoRef.current?.play().catch(() => {});
                      return;
                    }
                  } else if (vid) {
                    jumpVideoTo(loopRange.start);
                    vid.play().catch(() => {});
                    blurVideoRef.current?.play().catch(() => {});
                    return;
                  }
                }
                if (hasCustomSequence) {
                  const nextIdx = activeSeqIdxRef.current + 1;
                  const vid = videoRef.current;
                  if (nextIdx < clipSequence.length) {
                    jumpVideoTo(clipSequence[nextIdx].source_start, nextIdx);
                    vid?.play().catch(() => {});
                    blurVideoRef.current?.play().catch(() => {});
                    return;
                  }
                  if (loopPlayback) {
                    jumpVideoTo(clipSequence[0].source_start, 0);
                    vid?.play().catch(() => {});
                    blurVideoRef.current?.play().catch(() => {});
                    return;
                  }
                }
                if (loopPlayback) {
                  const vid = videoRef.current;
                  jumpVideoTo(0);
                  vid?.play().catch(() => {});
                  blurVideoRef.current?.play().catch(() => {});
                  return;
                }
                blurVideoRef.current?.pause();
                onPlayStateChange(false);
                if (tempSkipRange) onClearTempSkipRange();
              }}
              onError={(e) => {
                if (!project.preview_transcoded && autoRebuiltForProjectRef.current !== project.project_id) {
                  autoRebuiltForProjectRef.current = project.project_id;
                  onRebuildPreview();
                  return;
                }
                const mediaErr = e.currentTarget.error;
                const detail = mediaErr
                  ? `MediaError code ${mediaErr.code}${mediaErr.message ? `: ${mediaErr.message}` : ''}`
                  : 'Unable to decode video preview.';
                setVideoError(detail);
                onPlayStateChange(false);
              }}
              onClick={() => !eraseDrawMode && !zoomPickMode && !wbPickMode && togglePlay()}
              style={{
                filter: cssFilter,
                objectPosition: smartObjectPosition,
              }}
              className={`relative z-10 w-full h-full ${
                eraseDrawMode || zoomPickMode || wbPickMode ? 'cursor-crosshair' : 'cursor-pointer'
              } ${
                (adjustments.reframe_mode === 'crop' || adjustments.reframe_mode === 'smart') &&
                adjustments.aspect_ratio !== 'original'
                  ? 'object-cover'
                  : 'object-contain'
              }`}
            />

            {!removalPreviewUrl && (
              <LiveFxCanvas
                videoRef={videoRef}
                width={frameDimensions.width}
                height={frameDimensions.height}
                currentTime={currentTime}
                isPlaying={isPlaying}
                effects={studioEffects}
              />
            )}
          </div>

          {/* Live PiP Study Screenshots & Split-Screen Overlays */}
          {!removalPreviewUrl &&
            activePipOverlays.map((pip) => {
              if (pip.layout === 'split-top' || pip.layout === 'split-bottom') {
                return (
                  <div
                    key={pip.id}
                    className={`absolute left-0 right-0 h-1/2 z-[18] bg-[#0c0f18]/95 flex items-center justify-center p-2 pointer-events-none ${
                      pip.layout === 'split-top'
                        ? 'top-0 border-b-2 border-cyan-400/80'
                        : 'bottom-0 border-t-2 border-cyan-400/80'
                    }`}
                  >
                    <img
                      src={pip.url}
                      alt={pip.label}
                      className="max-w-full max-h-full object-contain rounded"
                    />
                  </div>
                );
              }
              const posStyle: React.CSSProperties = {
                width: `${Math.round(pip.scale * 100)}%`,
                maxHeight: '48%',
              };
              if (pip.layout === 'card-tl') {
                posStyle.top = isVerticalFrame ? '12%' : '5%';
                posStyle.left = '4%';
              } else if (pip.layout === 'card-bl') {
                posStyle.bottom = isVerticalFrame ? '23%' : '10%';
                posStyle.left = '4%';
              } else if (pip.layout === 'card-br') {
                posStyle.bottom = isVerticalFrame ? '23%' : '10%';
                posStyle.right = isVerticalFrame ? '17%' : '4%';
              } else {
                posStyle.top = isVerticalFrame ? '12%' : '5%';
                posStyle.right = isVerticalFrame ? '17%' : '4%';
              }
              return (
                <div
                  key={pip.id}
                  style={posStyle}
                  className={`absolute z-[18] overflow-hidden border-2 border-white/80 shadow-xl bg-black pointer-events-none ${
                    pip.rounded ? 'rounded-xl' : 'rounded-none'
                  }`}
                >
                  <img src={pip.url} alt={pip.label} className="w-full h-full object-contain" />
                </div>
              );
            })}

          {/* Live Floating Product & Shade Callout Tags */}
          {!removalPreviewUrl &&
            activeProductTags.map((tag) => {
              const cls = tagThemeClasses(tag.theme);
              const posStyle: React.CSSProperties = {};
              if (tag.position === 'top-right') {
                posStyle.top = isVerticalFrame ? '13%' : '6%';
                posStyle.right = isVerticalFrame ? '18%' : '4.5%';
              } else if (tag.position === 'bottom-left') {
                posStyle.bottom = isVerticalFrame ? '24%' : '12%';
                posStyle.left = '4.5%';
              } else if (tag.position === 'bottom-right') {
                posStyle.bottom = isVerticalFrame ? '24%' : '12%';
                posStyle.right = isVerticalFrame ? '18%' : '4.5%';
              } else {
                posStyle.top = isVerticalFrame ? '13%' : '6%';
                posStyle.left = '4.5%';
              }
              return (
                <div
                  key={tag.id}
                  style={posStyle}
                  className={`absolute z-[19] max-w-[74%] px-3 py-2 rounded-xl border shadow-xl flex items-stretch gap-2 pointer-events-none ${cls.box}`}
                >
                  <div className={`w-1 rounded-full shrink-0 ${cls.accent}`} />
                  <div className="min-w-0 leading-tight">
                    {tag.brand && (
                      <div className="text-[9px] font-bold uppercase tracking-wider text-fuchsia-300 truncate">
                        {tag.brand}
                      </div>
                    )}
                    <div className={`text-xs font-bold truncate ${cls.title}`}>
                      {tag.product || 'Product'}
                    </div>
                    {tag.shade && (
                      <div className={`text-[10px] truncate mt-0.5 ${cls.sub}`}>
                        Shade: {tag.shade}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

          {/* Active Sequence / Speed Ramp / Close-Up HUD Pill */}
          {(activeSequenceClip || activeSpeedRamp || activeZoom.activeCue) &&
            !zoomPickMode &&
            !wbPickMode &&
            !removalPreviewUrl && (
              <div className="absolute top-2.5 left-2.5 z-[22] flex items-center gap-1.5 flex-wrap pointer-events-none">
                {activeSequenceClip && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 shadow ${
                      activeSequenceClip.kind === 'moved'
                        ? 'bg-purple-400/95 text-zinc-950'
                        : activeSequenceClip.kind === 'copied'
                        ? 'bg-teal-400/95 text-zinc-950'
                        : 'bg-zinc-900/85 text-zinc-200 border border-white/20'
                    }`}
                  >
                    <MoveRight className="w-3 h-3" />
                    Clip {Math.min(clipSequence.length, activeSequenceIndex + 1)}/{clipSequence.length}
                    {activeSequenceClip.kind !== 'original'
                      ? ` · ${activeSequenceClip.kind === 'moved' ? 'Moved' : 'Copy'}`
                      : ''}
                  </span>
                )}
                {activeSpeedRamp && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-400/90 text-zinc-950 text-[10px] font-bold flex items-center gap-1 shadow">
                    <Gauge className="w-3 h-3" />
                    {activeSpeedRamp.speed}x {activeSpeedRamp.mute_audio ? '· Muted' : ''}
                  </span>
                )}
                {activeZoom.activeCue && (
                  <span className="px-2 py-0.5 rounded-full bg-cyan-400/90 text-zinc-950 text-[10px] font-bold shadow">
                    {activeZoom.scale.toFixed(2)}x Close-Up
                  </span>
                )}
              </div>
            )}

          {wbPickMode && (
            <div
              onClick={handleWbPickClick}
              className="absolute inset-0 z-[27] cursor-crosshair bg-amber-950/5"
            />
          )}

          {zoomPickMode && !wbPickMode && (
            <div
              onClick={handleZoomPickClick}
              className="absolute inset-0 z-[26] cursor-crosshair bg-cyan-950/10"
            >
              {zoomCues
                .filter((z) => z.enabled)
                .map((z) => (
                  <div
                    key={z.id}
                    style={{ left: `${z.x * 100}%`, top: `${z.y * 100}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center"
                  >
                    <div className="w-7 h-7 rounded-full border-2 border-cyan-300 bg-cyan-400/25 flex items-center justify-center shadow-lg">
                      <div className="w-1.5 h-1.5 rounded-full bg-white" />
                    </div>
                    <span className="mt-0.5 px-1.5 py-0.5 rounded bg-black/80 text-cyan-200 text-[9px] font-semibold whitespace-nowrap">
                      {z.label} ({z.scale}x)
                    </span>
                  </div>
                ))}
            </div>
          )}

          {removalPreviewUrl && (
            <div className="absolute inset-0 z-[25] bg-black flex items-center justify-center">
              <img
                src={removalPreviewUrl}
                alt="AI FX / Object removal preview"
                className="w-full h-full object-contain"
              />
              <button
                onClick={onClearRemovalPreview}
                className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-emerald-500 text-zinc-950 text-[11px] font-semibold shadow flex items-center gap-1 hover:bg-emerald-400"
              >
                Snapshot Preview <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {(eraseDrawMode || activeRegionsAtTime.length > 0) && !removalPreviewUrl && !zoomPickMode && !wbPickMode && (
            <svg
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              onPointerDown={handleDrawPointerDown}
              onPointerMove={handleDrawPointerMove}
              onPointerUp={handleDrawPointerUp}
              onPointerCancel={handleDrawPointerUp}
              className={`absolute inset-0 z-20 w-full h-full ${
                eraseDrawMode ? 'pointer-events-auto cursor-crosshair touch-none' : 'pointer-events-none'
              }`}
            >
              {activeRegionsAtTime.map((reg) => {
                const ptsStr = reg.points.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ');
                if (reg.tool === 'box' && reg.points.length >= 2) {
                  const xs = reg.points.map((p) => p.x * 1000);
                  const ys = reg.points.map((p) => p.y * 1000);
                  const x = Math.min(...xs);
                  const y = Math.min(...ys);
                  return (
                    <rect
                      key={reg.id}
                      x={x}
                      y={y}
                      width={Math.max(4, Math.max(...xs) - x)}
                      height={Math.max(4, Math.max(...ys) - y)}
                      fill="rgba(244, 63, 94, 0.28)"
                      stroke="#fb7185"
                      strokeWidth="4"
                      strokeDasharray="10 6"
                    />
                  );
                }
                if (reg.tool === 'lasso') {
                  return (
                    <polygon
                      key={reg.id}
                      points={ptsStr}
                      fill="rgba(244, 63, 94, 0.28)"
                      stroke="#fb7185"
                      strokeWidth="4"
                      strokeDasharray="10 6"
                    />
                  );
                }
                return (
                  <polyline
                    key={reg.id}
                    points={ptsStr}
                    fill="none"
                    stroke="rgba(244, 63, 94, 0.55)"
                    strokeWidth={Math.max(12, reg.brush_size * 1000)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              })}

              {draftPoints.length >= 2 &&
                (eraseTool === 'box' ? (
                  <rect
                    x={Math.min(draftPoints[0].x, draftPoints[1].x) * 1000}
                    y={Math.min(draftPoints[0].y, draftPoints[1].y) * 1000}
                    width={Math.abs(draftPoints[1].x - draftPoints[0].x) * 1000}
                    height={Math.abs(draftPoints[1].y - draftPoints[0].y) * 1000}
                    fill="rgba(0, 210, 211, 0.25)"
                    stroke="#00d2d3"
                    strokeWidth="4"
                  />
                ) : eraseTool === 'lasso' ? (
                  <polygon
                    points={draftPoints.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ')}
                    fill="rgba(0, 210, 211, 0.25)"
                    stroke="#00d2d3"
                    strokeWidth="4"
                  />
                ) : (
                  <polyline
                    points={draftPoints.map((p) => `${p.x * 1000},${p.y * 1000}`).join(' ')}
                    fill="none"
                    stroke="rgba(0, 210, 211, 0.65)"
                    strokeWidth={Math.max(12, eraseBrushSize * 1000)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}
            </svg>
          )}

          {showSafeZone && (
            <div className="absolute inset-0 z-20 pointer-events-none">
              <div className="absolute top-0 left-0 right-0 h-[11%] bg-amber-500/15 border-b border-dashed border-amber-400/70 flex items-end justify-center pb-1">
                <span className="text-[9px] font-semibold uppercase tracking-wider text-amber-300">
                  Top UI Safe Margin
                </span>
              </div>
              <div className="absolute top-[11%] bottom-[22%] right-0 w-[16%] bg-amber-500/15 border-l border-dashed border-amber-400/70 flex items-center justify-center">
                <span className="text-[8px] font-semibold uppercase text-amber-300 -rotate-90 whitespace-nowrap">
                  Like / Share UI
                </span>
              </div>
              <div className="absolute bottom-0 left-0 right-0 h-[22%] bg-amber-500/15 border-t border-dashed border-amber-400/70 flex items-start justify-center pt-1">
                <span className="text-[9px] font-semibold uppercase tracking-wider text-amber-300">
                  Caption / Audio Bar Danger Zone
                </span>
              </div>
            </div>
          )}

          {!isPlaying && !videoError && !rebuildingPreview && !eraseDrawMode && !zoomPickMode && !wbPickMode && !removalPreviewUrl && (
            <button
              onClick={togglePlay}
              aria-label="Play video"
              className="absolute z-20 w-14 h-14 rounded-full bg-black/55 hover:bg-black/75 border border-white/25 text-white flex items-center justify-center backdrop-blur-sm transition shadow-xl"
            >
              <Play className="w-6 h-6 fill-current ml-0.5" />
            </button>
          )}

          {rebuildingPreview && (
            <div className="absolute inset-0 z-30 bg-black/80 flex flex-col items-center justify-center p-6 text-center gap-2">
              <Loader2 className="w-8 h-8 text-cyan-400 animate-spin" />
              <div className="text-sm font-medium text-white">Optimizing Preview for Chrome...</div>
              <div className="text-xs text-zinc-400 max-w-xs">
                Transcoding to standard H.264 + stereo AAC
              </div>
            </div>
          )}

          {videoError && !rebuildingPreview && (
            <div className="absolute inset-0 z-30 bg-black/85 flex flex-col items-center justify-center p-4 text-center gap-2 overflow-y-auto">
              <AlertTriangle className="w-8 h-8 text-amber-400 shrink-0" />
              <div className="text-sm font-medium text-white">Preview Playback Error</div>
              <div className="text-[11px] text-zinc-300 break-words max-w-full px-2">{videoError}</div>
              <div className="text-[10px] font-mono text-zinc-400 break-all max-w-full px-2">
                {project.filename} · {project.width}x{project.height} · {project.video_codec || '?'}/{project.audio_codec || 'none'} · preview: {String(Boolean(project.preview_transcoded))}
              </div>
              {project.preview_note && (
                <div className="text-[10px] font-mono text-amber-300/90 break-words max-w-full px-2">
                  {project.preview_note}
                </div>
              )}
              <button
                onClick={() => {
                  setVideoError(null);
                  onRebuildPreview();
                }}
                className="mt-1 px-3 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Rebuild Chrome Preview
              </button>
            </div>
          )}

          {activeCue && !removalPreviewUrl && (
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
        <div className="flex items-center gap-2 text-xs font-mono text-zinc-300 min-w-[130px]">
          <span className="text-cyan-400 font-semibold">{formatTime(displayCurrentTime, true)}</span>
          <span className="text-zinc-600">/</span>
          <span>{formatTime(seqTotalDuration, true)}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={restartFromBeginning}
            title="Start video from the beginning 00:00 (Home or 0)"
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-studio-elevated hover:bg-zinc-800 text-cyan-300 border border-cyan-500/35 transition"
          >
            <SkipBack className="w-3.5 h-3.5 fill-current" />
            <span className="hidden sm:inline">Start</span>
          </button>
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
          <button
            onClick={onToggleLoopPlayback}
            aria-pressed={loopPlayback}
            title={loopPlayback ? 'Loop playback: ON (click to stop looping)' : 'Loop playback: OFF (repeat video forever)'}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition ${
              loopPlayback
                ? 'bg-cyan-400/15 text-cyan-300 border-cyan-400/50 shadow-sm'
                : 'bg-studio-elevated hover:bg-zinc-800 text-zinc-400 border-studio-border'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>Loop: {loopPlayback ? 'ON' : 'OFF'}</span>
          </button>
          <button
            onClick={onToggleRangeLoop}
            aria-pressed={Boolean(loopRange)}
            title={
              loopRange
                ? `A-B Loop active (${formatTime(loopRange.start, true)}–${formatTime(loopRange.end, true)}) — click to clear`
                : 'Loop only the selected timeline range (or 5s around playhead if none is selected)'
            }
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition ${
              loopRange
                ? 'bg-amber-400/20 text-amber-200 border-amber-400/60 shadow-sm'
                : 'bg-studio-elevated hover:bg-zinc-800 text-zinc-400 border-studio-border'
            }`}
          >
            <span>{loopRange ? 'A-B: ON' : 'A-B Loop'}</span>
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
