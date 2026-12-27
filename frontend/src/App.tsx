import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import {
  AlertCircle,
  Check,
  Eraser,
  Music,
  Scissors,
  Sliders,
  Sparkles,
  Subtitles,
  Wand2,
  X,
} from 'lucide-react';
import {
  checkHealth,
  cleanupProjectExports,
  deleteProject,
  detectCuts,
  findHighlights,
  generateSplitPlan,
  listProjects,
  loadProject,
  previewObjectRemoval,
  previewVideoFx,
  rebuildPreview,
  runSmartReframe,
  saveProjectState,
  startExportSplitsJob,
  startTranscribeJob,
  subscribeJob,
  TranscribeResult,
  uploadMusic,
  uploadVideo,
} from './api/client';
import {
  ClipSequenceItem,
  computeEffectiveDurationWithRamps,
  DEFAULT_WHITE_BALANCE,
  deleteStylePreset,
  LabeledManualSegment,
  listStylePresets,
  PipOverlayItem,
  ProductTagOverlay,
  ProjectMetadataWithSegments,
  saveStylePreset,
  SpeedRampSegment,
  startExportJobWithMotion,
  StylePreset,
  StylePresetCategory,
  transcribeVoiceover,
  uploadPipImage,
  uploadVoiceover,
  VoiceoverTrack,
  WhiteBalanceSettings,
  ZoomCue,
} from './api/studioExtras';
import { AdjustTab } from './components/AdjustTab';
import { AudioTab } from './components/AudioTab';
import { BeforeAfterModal } from './components/BeforeAfterModal';
import { CapCutTemplatesModal } from './components/CapCutTemplatesModal';
import { ClipSequenceTrack } from './components/ClipSequenceTrack';
import { DictionaryModal } from './components/DictionaryModal';
import { ExportModal } from './components/ExportModal';
import { FxTab } from './components/FxTab';
import { GuideModal } from './components/GuideModal';
import { IdleAutoCloseGuard } from './components/IdleAutoCloseGuard';
import { LiveAudioMixer } from './components/LiveAudioMixer';
import { MotionTimelineStrip } from './components/MotionTimelineStrip';
import { ObjectEraseTab } from './components/ObjectEraseTab';
import { RecentProjectsDrawer } from './components/RecentProjectsDrawer';
import { SmartCutTab } from './components/SmartCutTab';
import { SplitTab } from './components/SplitTab';
import { StitchModal, StitchMode } from './components/StitchModal';
import { StylePresetsModal } from './components/StylePresetsModal';
import { SubtitlesTab } from './components/SubtitlesTab';
import { Timeline } from './components/Timeline';
import { TopBar } from './components/TopBar';
import { VideoPreview } from './components/VideoPreview';
import { CapCutTemplate } from './data/capcutTemplates';
import { useEditorStore } from './store/useEditorStore';
import {
  AsrEngine,
  AudioSettings,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_AUDIO,
  DEFAULT_FILLER_WORDS,
  DEFAULT_SUBTITLE_STYLE,
  DEFAULT_VIDEO_FX,
  ExportedSplitResult,
  ExportPresetConfig,
  ExportVideoResult,
  HealthInfo,
  HighlightClip,
  InspectorTab,
  JobProgress,
  ManualSegment,
  NormPoint,
  ProjectMetadata,
  ProjectSummary,
  ReframeKeyframe,
  RemovalMethod,
  RemovalRegion,
  RemovalTool,
  ResolutionOption,
  RetakeGroup,
  SilenceGap,
  SplitPart,
  StudioEffectItem,
  SubtitleCue,
  SubtitleStyle,
  TimeRange,
  VadMode,
  VideoAdjustments,
  VideoFxSettings,
  WhisperModelSize,
  WordToken,
} from './types/editor';
import {
  ClipClipboard,
  computeSequenceLayout,
  extractSlicesFromSequence,
  moveSequenceItem,
  pasteClipIntoSequence,
  removeSeqRangeFromSequence,
  removeSequenceItem,
  sequenceTimeToSource,
  sourceToSequenceTime,
  splitSequenceAtTime,
} from './utils/clipSequence';
import {
  applyRangeCutToSegments,
  collectAllCutRanges,
  formatTime,
  rebuildSubtitleCuesFromWords,
  snapEdgeToNaturalBoundary,
} from './utils/time';
import { APP_VERSION } from './version';

const TABS: Array<{ id: InspectorTab; label: string; icon: React.ReactNode }> = [
  { id: 'smart-cut', label: 'Cut', icon: <Sparkles className="w-3.5 h-3.5" /> },
  { id: 'subtitles', label: 'Subs', icon: <Subtitles className="w-3.5 h-3.5" /> },
  { id: 'split', label: 'Split', icon: <Scissors className="w-3.5 h-3.5" /> },
  { id: 'fx', label: 'AI FX', icon: <Wand2 className="w-3.5 h-3.5" /> },
  { id: 'erase', label: 'Erase', icon: <Eraser className="w-3.5 h-3.5" /> },
  { id: 'adjust', label: 'Adjust', icon: <Sliders className="w-3.5 h-3.5" /> },
  { id: 'audio', label: 'Audio', icon: <Music className="w-3.5 h-3.5" /> },
];

interface MaxQualitySnapshot {
  modelSize: WhisperModelSize;
  asrEngine: AsrEngine;
  vadMode: VadMode;
  tightTimestamps: boolean;
  naturalSnap: boolean;
  eraseDefaultMethod: RemovalMethod;
  adjustments: VideoAdjustments;
  audio: AudioSettings;
  subtitleAnimatePop: boolean;
}

function buildInitialSegmentsFromMeta(meta: ProjectMetadata): LabeledManualSegment[] | undefined {
  const segs = (meta as ProjectMetadataWithSegments).stitched_segments;
  if (!Array.isArray(segs) || segs.length === 0) return undefined;
  return segs.map((s, idx) => ({
    id: s.id || `stitch_clip_${idx + 1}`,
    start: s.start,
    end: s.end,
    deleted: false,
    label: s.label || `Clip ${idx + 1}`,
  }));
}

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const cancelTranscribeRef = useRef<(() => Promise<void>) | null>(null);
  const cancelExportRef = useRef<(() => Promise<void>) | null>(null);
  const cancelSplitsRef = useRef<(() => Promise<void>) | null>(null);
  const skipNextAutoSaveRef = useRef(false);
  const preMaxQualityRef = useRef<MaxQualitySnapshot | null>(null);
  const voMutedVideoRef = useRef(false);

  const words = useEditorStore((s) => s.words);
  const silences = useEditorStore((s) => s.silences);
  const retakes = useEditorStore((s) => s.retakes);
  const manualSegments = useEditorStore((s) => s.manualSegments);
  const subtitles = useEditorStore((s) => s.subtitles);
  const removalRegions = useEditorStore((s) => s.removalRegions);
  const clipSequence = useEditorStore((s) => s.clipSequence);

  const setSilences = useEditorStore((s) => s.setSilences);
  const setManualSegments = useEditorStore((s) => s.setManualSegments);
  const setSubtitles = useEditorStore((s) => s.setSubtitles);
  const setRemovalRegions = useEditorStore((s) => s.setRemovalRegions);
  const setClipSequence = useEditorStore((s) => s.setClipSequence);
  const applyBatch = useEditorStore((s) => s.applyBatch);
  const resetEditable = useEditorStore((s) => s.resetEditable);

  const pastCount = useStore(useEditorStore.temporal, (s) => s.pastStates.length);
  const futureCount = useStore(useEditorStore.temporal, (s) => s.futureStates.length);

  const handleUndo = useCallback(() => {
    useEditorStore.temporal.getState().undo();
  }, []);

  const handleRedo = useCallback(() => {
    useEditorStore.temporal.getState().redo();
  }, []);

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [project, setProject] = useState<ProjectMetadata | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [rebuildingPreview, setRebuildingPreview] = useState(false);
  const [uploadingMusic, setUploadingMusic] = useState(false);
  const [uploadingPip, setUploadingPip] = useState(false);
  const [activeTab, setActiveTab] = useState<InspectorTab>('smart-cut');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [infoToast, setInfoToast] = useState<string | null>(null);

  const [showProjectsDrawer, setShowProjectsDrawer] = useState(false);
  const [showStitchModal, setShowStitchModal] = useState(false);
  const [stitchMode, setStitchMode] = useState<StitchMode>('full');
  const [stitchClipDuration, setStitchClipDuration] = useState<number>(1.0);
  const [pendingStitchFiles, setPendingStitchFiles] = useState<File[]>([]);
  const [showTemplatesModal, setShowTemplatesModal] = useState(false);
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<CapCutTemplate | null>(null);
  const [showBeforeAfterModal, setShowBeforeAfterModal] = useState(false);
  const [showStylesModal, setShowStylesModal] = useState(false);
  const [showDictionaryModal, setShowDictionaryModal] = useState(false);
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [customStylePresets, setCustomStylePresets] = useState<StylePreset[]>([]);
  const [savingStylePreset, setSavingStylePreset] = useState(false);
  const [recentProjects, setRecentProjects] = useState<ProjectSummary[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopPlayback, setLoopPlayback] = useState(false);
  const [loopRange, setLoopRange] = useState<TimeRange | null>(null);
  const [skipCuts, setSkipCuts] = useState(true);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [rippleView, setRippleView] = useState(false);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [selectedRange, setSelectedRange] = useState<TimeRange | null>(null);
  const [clipboard, setClipboard] = useState<ClipClipboard | null>(null);
  const [activeSequenceIndex, setActiveSequenceIndex] = useState(0);
  const [naturalSnap, setNaturalSnap] = useState(true);
  const [tempSkipRange, setTempSkipRange] = useState<TimeRange | null>(null);

  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);
  const [adjustments, setAdjustments] = useState<VideoAdjustments>(DEFAULT_ADJUSTMENTS);
  const [audio, setAudio] = useState<AudioSettings>(DEFAULT_AUDIO);
  const [videoFx, setVideoFx] = useState<VideoFxSettings>(DEFAULT_VIDEO_FX);
  const [speedRamps, setSpeedRamps] = useState<SpeedRampSegment[]>([]);
  const [zoomCues, setZoomCues] = useState<ZoomCue[]>([]);
  const [zoomPickMode, setZoomPickMode] = useState(false);
  const [repickingZoomId, setRepickingZoomId] = useState<string | null>(null);
  const [voiceoverTracks, setVoiceoverTracks] = useState<VoiceoverTrack[]>([]);
  const [transcribingVoId, setTranscribingVoId] = useState<string | null>(null);
  const [whiteBalance, setWhiteBalance] = useState<WhiteBalanceSettings>(DEFAULT_WHITE_BALANCE);
  const [wbPickMode, setWbPickMode] = useState(false);
  const [productTags, setProductTags] = useState<ProductTagOverlay[]>([]);
  const [pipOverlays, setPipOverlays] = useState<PipOverlayItem[]>([]);

  const [detectedLanguage, setDetectedLanguage] = useState<string | null>(null);
  const [engineUsed, setEngineUsed] = useState<string | null>(null);
  const [vadUsed, setVadUsed] = useState<string | null>(null);
  const [vadMode, setVadMode] = useState<VadMode>('silero');
  const [tightTimestamps, setTightTimestamps] = useState(true);
  const [modelSize, setModelSize] = useState<WhisperModelSize>('large-v3-turbo');
  const [asrEngine, setAsrEngine] = useState<AsrEngine>('auto');
  const [fillerWords, setFillerWords] = useState<string[]>(DEFAULT_FILLER_WORDS);
  const [silenceThresholdDb, setSilenceThresholdDb] = useState(-35);
  const [minSilenceDuration, setMinSilenceDuration] = useState(0.55);
  const [paddingSeconds, setPaddingSeconds] = useState(0.14);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeProgress, setTranscribeProgress] = useState<JobProgress | null>(null);
  const [isRescanning, setIsRescanning] = useState(false);

  const [highlights, setHighlights] = useState<HighlightClip[]>([]);
  const [isFindingHighlights, setIsFindingHighlights] = useState(false);
  const [splitParts, setSplitParts] = useState<SplitPart[]>([]);
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [isExportingSplits, setIsExportingSplits] = useState(false);
  const [splitExportProgress, setSplitExportProgress] = useState<JobProgress | null>(null);
  const [exportedSplitsResult, setExportedSplitsResult] = useState<ExportedSplitResult | null>(null);

  const [reframeKeyframes, setReframeKeyframes] = useState<ReframeKeyframe[]>([]);
  const [reframeMeta, setReframeMeta] = useState<{ detector: string; faceHits: number } | null>(null);
  const [isTrackingReframe, setIsTrackingReframe] = useState(false);

  const [eraseDrawMode, setEraseDrawMode] = useState(false);
  const [eraseTool, setEraseTool] = useState<RemovalTool>('lasso');
  const [eraseBrushSize, setEraseBrushSize] = useState(0.04);
  const [eraseDefaultMethod, setEraseDefaultMethod] = useState<RemovalMethod>('lama');
  const [isPreviewingRemoval, setIsPreviewingRemoval] = useState(false);
  const [removalPreviewUrl, setRemovalPreviewUrl] = useState<string | null>(null);
  const [isPreviewingFx, setIsPreviewingFx] = useState(false);
  const [fxPreviewUrl, setFxPreviewUrl] = useState<string | null>(null);

  const [showExportModal, setShowExportModal] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<JobProgress | null>(null);
  const [exportResult, setExportResult] = useState<ExportVideoResult | null>(null);

  const flashToast = useCallback((msg: string) => {
    setInfoToast(msg);
    window.setTimeout(() => {
      setInfoToast((curr) => (curr === msg ? null : curr));
    }, 3600);
  }, []);

  const refreshProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const items = await listProjects();
      setRecentProjects(items);
    } catch {
      // Ignore transient error
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  const refreshStylePresets = useCallback(async () => {
    try {
      const items = await listStylePresets();
      setCustomStylePresets(items);
    } catch {
      // Ignore transient error
    }
  }, []);

  useEffect(() => {
    checkHealth()
      .then((res) => {
        setHealth(res);
        if (!res.ffmpeg) {
          setErrorBanner('FFmpeg was not detected by the backend. Install it with: brew install ffmpeg');
        }
        if (!res.lama_inpainting) {
          setEraseDefaultMethod('inpaint');
        }
      })
      .catch(() => {
        setErrorBanner(
          'Backend API is not responding on http://localhost:8000. Check your ./start.sh terminal output.',
        );
      });
    refreshProjects();
    refreshStylePresets();
  }, [refreshProjects, refreshStylePresets]);

  const buildCurrentStatePayload = useCallback(
    () => ({
      words,
      silences,
      retakes,
      manualSegments,
      subtitles,
      clipSequence,
      subtitleStyle,
      adjustments,
      audio,
      videoFx,
      speedRamps,
      zoomCues,
      voiceoverTracks,
      whiteBalance,
      productTags,
      pipOverlays,
      loopPlayback,
      loopRange,
      activeTemplateId,
      detectedLanguage,
      engineUsed,
      vadUsed,
      vadMode,
      tightTimestamps,
      modelSize,
      asrEngine,
      fillerWords,
      silenceThresholdDb,
      minSilenceDuration,
      paddingSeconds,
      highlights,
      splitParts,
      reframeKeyframes,
      reframeMeta,
      removalRegions,
      showSafeZone,
    }),
    [
      words,
      silences,
      retakes,
      manualSegments,
      subtitles,
      clipSequence,
      subtitleStyle,
      adjustments,
      audio,
      videoFx,
      speedRamps,
      zoomCues,
      voiceoverTracks,
      whiteBalance,
      productTags,
      pipOverlays,
      loopPlayback,
      loopRange,
      activeTemplateId,
      detectedLanguage,
      engineUsed,
      vadUsed,
      vadMode,
      tightTimestamps,
      modelSize,
      asrEngine,
      fillerWords,
      silenceThresholdDb,
      minSilenceDuration,
      paddingSeconds,
      highlights,
      splitParts,
      reframeKeyframes,
      reframeMeta,
      removalRegions,
      showSafeZone,
    ],
  );

  useEffect(() => {
    if (!project) return;
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      return;
    }

    setSaveStatus('saving');
    const timer = window.setTimeout(() => {
      saveProjectState(project.project_id, buildCurrentStatePayload())
        .then(() => setSaveStatus('saved'))
        .catch(() => setSaveStatus('idle'));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [project, buildCurrentStatePayload]);

  const handleFlushStateBeforeAutoClose = useCallback(async () => {
    if (!project) return;
    try {
      await saveProjectState(project.project_id, buildCurrentStatePayload());
    } catch {
      // Ignore save error during shutdown
    }
  }, [project, buildCurrentStatePayload]);

  const isStudioBusy = Boolean(
    isPlaying ||
      uploading ||
      rebuildingPreview ||
      uploadingMusic ||
      uploadingPip ||
      isTranscribing ||
      isRescanning ||
      isFindingHighlights ||
      isGeneratingPlan ||
      isExportingSplits ||
      isTrackingReframe ||
      isPreviewingRemoval ||
      isPreviewingFx ||
      isExporting ||
      transcribingVoId,
  );

  const cutRanges = useMemo(
    () => collectAllCutRanges(words, silences, manualSegments, adjustments.min_keep_duration),
    [words, silences, manualSegments, adjustments.min_keep_duration],
  );

  const effectiveTimelineDuration = useMemo(() => {
    if (!project) return 0;
    if (clipSequence.length > 0) return computeSequenceLayout(clipSequence).totalDuration;
    return project.duration;
  }, [project, clipSequence]);

  const effectiveTimelineTime = useMemo(() => {
    if (clipSequence.length > 0) {
      return sourceToSequenceTime(clipSequence, activeSequenceIndex, currentTime);
    }
    return currentTime;
  }, [clipSequence, activeSequenceIndex, currentTime]);

  const effectiveDuration = useMemo(() => {
    if (!project) return 0;
    return computeEffectiveDurationWithRamps(
      project.duration,
      cutRanges,
      adjustments.speed,
      speedRamps,
      clipSequence,
    );
  }, [project, cutRanges, adjustments.speed, speedRamps, clipSequence]);

  const isMaxQuality = useMemo(() => {
    const codecMax =
      !health?.hevc_encoder ||
      adjustments.video_codec === 'hevc_10bit' ||
      adjustments.video_codec === 'prores';
    return (
      modelSize === 'large-v3' &&
      tightTimestamps &&
      naturalSnap &&
      adjustments.quality_tier === 'master' &&
      adjustments.high_precision_ai &&
      adjustments.detail_enhance &&
      adjustments.audio_bitrate === '320k' &&
      codecMax &&
      audio.denoise &&
      audio.vocal_polish &&
      audio.normalize &&
      audio.two_pass_loudnorm
    );
  }, [modelSize, tightTimestamps, naturalSnap, adjustments, audio, health]);

  const handleApplyMaxQuality = useCallback(() => {
    if (isMaxQuality) {
      const prev = preMaxQualityRef.current;
      preMaxQualityRef.current = null;
      if (prev) {
        setModelSize(prev.modelSize);
        setAsrEngine(prev.asrEngine);
        setVadMode(prev.vadMode);
        setTightTimestamps(prev.tightTimestamps);
        setNaturalSnap(prev.naturalSnap);
        setEraseDefaultMethod(prev.eraseDefaultMethod);
        setAdjustments((curr) => ({
          ...curr,
          cut_style: prev.adjustments.cut_style,
          cut_crossfade_ms: prev.adjustments.cut_crossfade_ms,
          min_keep_duration: prev.adjustments.min_keep_duration,
          quality_tier: prev.adjustments.quality_tier,
          video_codec: prev.adjustments.video_codec,
          audio_bitrate: prev.adjustments.audio_bitrate,
          use_hardware_encoding: prev.adjustments.use_hardware_encoding,
          high_precision_ai: prev.adjustments.high_precision_ai,
          hdr_mode: prev.adjustments.hdr_mode,
          detail_enhance: prev.adjustments.detail_enhance,
        }));
        setAudio((curr) => ({
          ...curr,
          denoise: prev.audio.denoise,
          denoise_mode: prev.audio.denoise_mode,
          denoise_strength: prev.audio.denoise_strength,
          vocal_polish: prev.audio.vocal_polish,
          normalize: prev.audio.normalize,
          two_pass_loudnorm: prev.audio.two_pass_loudnorm,
          target_lufs: prev.audio.target_lufs,
          music_ducking: prev.audio.music_ducking,
        }));
        setSubtitleStyle((curr) => ({ ...curr, animate_pop: prev.subtitleAnimatePop }));
      } else {
        setModelSize('large-v3-turbo');
        setAsrEngine('auto');
        setAdjustments((curr) => ({
          ...curr,
          quality_tier: DEFAULT_ADJUSTMENTS.quality_tier,
          video_codec: DEFAULT_ADJUSTMENTS.video_codec,
          audio_bitrate: DEFAULT_ADJUSTMENTS.audio_bitrate,
          high_precision_ai: DEFAULT_ADJUSTMENTS.high_precision_ai,
          detail_enhance: DEFAULT_ADJUSTMENTS.detail_enhance,
        }));
        setAudio((curr) => ({
          ...curr,
          denoise: DEFAULT_AUDIO.denoise,
          vocal_polish: DEFAULT_AUDIO.vocal_polish,
          normalize: DEFAULT_AUDIO.normalize,
        }));
      }
      return;
    }

    preMaxQualityRef.current = {
      modelSize,
      asrEngine,
      vadMode,
      tightTimestamps,
      naturalSnap,
      eraseDefaultMethod,
      adjustments,
      audio,
      subtitleAnimatePop: subtitleStyle.animate_pop,
    };

    setModelSize('large-v3');
    setAsrEngine(health?.mlx_whisper ? 'mlx' : 'auto');
    setVadMode(health?.silero_vad ? 'silero' : 'db');
    setTightTimestamps(true);
    setNaturalSnap(true);
    setEraseDefaultMethod(health?.lama_inpainting ? 'lama' : 'inpaint');
    setSubtitleStyle((prev) => ({ ...prev, animate_pop: true }));
    setAdjustments((prev) => ({
      ...prev,
      cut_style: 'seamless',
      cut_crossfade_ms: 50,
      min_keep_duration: 0.25,
      quality_tier: 'master',
      video_codec: health?.hevc_encoder ? 'hevc_10bit' : 'h264',
      audio_bitrate: '320k',
      use_hardware_encoding: Boolean(health?.hardware_encoder || health?.hevc_encoder),
      high_precision_ai: true,
      hdr_mode: 'auto_tonemap',
      detail_enhance: true,
    }));
    setAudio((prev) => ({
      ...prev,
      denoise: true,
      denoise_mode: health?.deepfilternet ? 'neural' : health?.noisereduce ? 'studio' : 'ffmpeg',
      denoise_strength: 0.75,
      vocal_polish: true,
      normalize: true,
      two_pass_loudnorm: true,
      target_lufs: -14,
      music_ducking: true,
    }));
  }, [
    isMaxQuality,
    health,
    modelSize,
    asrEngine,
    vadMode,
    tightTimestamps,
    naturalSnap,
    eraseDefaultMethod,
    adjustments,
    audio,
    subtitleStyle.animate_pop,
  ]);

  const handleApplyCapCutTemplate = useCallback(
    (tpl: CapCutTemplate, targetDurationOverride?: number) => {
      const nextCodec =
        tpl.adjustments.video_codec === 'hevc_10bit' && !health?.hevc_encoder
          ? 'h264'
          : tpl.adjustments.video_codec;

      setAdjustments((prev) => ({
        ...prev,
        ...tpl.adjustments,
        ...(nextCodec ? { video_codec: nextCodec } : {}),
        use_hardware_encoding: Boolean(health?.hardware_encoder || health?.hevc_encoder),
      }));

      setSubtitleStyle((prev) => {
        const merged = { ...prev, ...tpl.subtitleStyle };
        if (
          words.length > 0 &&
          tpl.subtitleStyle.max_words_per_line &&
          tpl.subtitleStyle.max_words_per_line !== prev.max_words_per_line
        ) {
          setSubtitles(rebuildSubtitleCuesFromWords(words, merged.max_words_per_line));
        }
        return merged;
      });

      setAudio((prev) => {
        const {
          music_filename: _ignoreFile,
          music_original_name: _ignoreOrig,
          ...safeAudioPatch
        } = tpl.audio;
        return {
          ...prev,
          ...safeAudioPatch,
          denoise_mode:
            safeAudioPatch.denoise_mode ||
            (health?.deepfilternet ? 'neural' : health?.noisereduce ? 'studio' : 'ffmpeg'),
        };
      });

      setWhiteBalance(tpl.whiteBalance || DEFAULT_WHITE_BALANCE);

      const dur = targetDurationOverride ?? project?.duration ?? 0;
      const mappedFx: StudioEffectItem[] = (tpl.studioEffects || []).map((fx, idx) => ({
        ...fx,
        id: `tplfx_${tpl.id}_${idx}_${Date.now()}`,
        start: 0,
        end: dur > 0 ? Number(dur.toFixed(2)) : 0,
      }));

      setVideoFx(() => ({
        makeup: { ...DEFAULT_VIDEO_FX.makeup, ...(tpl.videoFx?.makeup || {}) },
        background: { ...DEFAULT_VIDEO_FX.background, ...(tpl.videoFx?.background || {}) },
        particles: { ...DEFAULT_VIDEO_FX.particles, ...(tpl.videoFx?.particles || {}) },
        studio_effects: mappedFx.length > 0 ? mappedFx : [],
      }));
      setFxPreviewUrl(null);
      setShowSafeZone(Boolean(tpl.showSafeZone));
      setActiveTemplateId(tpl.id);
      flashToast(`Applied CapCut Template: ${tpl.name}`);
    },
    [health, project?.duration, words, setSubtitles, flashToast],
  );

  const handleApplyStylePreset = useCallback(
    (preset: StylePreset) => {
      const nextCodec =
        preset.adjustments.video_codec === 'hevc_10bit' && !health?.hevc_encoder
          ? 'h264'
          : preset.adjustments.video_codec;

      setAdjustments((prev) => ({
        ...prev,
        ...preset.adjustments,
        ...(nextCodec ? { video_codec: nextCodec } : {}),
        use_hardware_encoding: Boolean(health?.hardware_encoder || health?.hevc_encoder),
      }));

      setSubtitleStyle((prev) => {
        const merged = { ...prev, ...preset.subtitleStyle };
        if (
          words.length > 0 &&
          preset.subtitleStyle.max_words_per_line &&
          preset.subtitleStyle.max_words_per_line !== prev.max_words_per_line
        ) {
          setSubtitles(rebuildSubtitleCuesFromWords(words, merged.max_words_per_line));
        }
        return merged;
      });

      setAudio((prev) => {
        const {
          music_filename: _ignoreFile,
          music_original_name: _ignoreOrig,
          ...safeAudioPatch
        } = preset.audio;
        return {
          ...prev,
          ...safeAudioPatch,
          denoise_mode:
            safeAudioPatch.denoise_mode ||
            (health?.deepfilternet ? 'neural' : health?.noisereduce ? 'studio' : 'ffmpeg'),
        };
      });

      if (preset.videoFx) {
        setVideoFx((prev) => ({
          ...prev,
          makeup: { ...prev.makeup, ...(preset.videoFx?.makeup || {}) },
          background: { ...prev.background, ...(preset.videoFx?.background || {}) },
          particles: { ...prev.particles, ...(preset.videoFx?.particles || {}) },
        }));
        setFxPreviewUrl(null);
      }

      setShowSafeZone(Boolean(preset.showSafeZone));
      flashToast(`Applied style: ${preset.name}`);
    },
    [health, words, setSubtitles, flashToast],
  );

  const handleSaveCurrentStylePreset = useCallback(
    async (meta: { name: string; description: string; category: StylePresetCategory }) => {
      setSavingStylePreset(true);
      try {
        const { music_filename: _mf, music_original_name: _mo, ...audioToSave } = audio;
        await saveStylePreset({
          name: meta.name,
          description: meta.description,
          category: meta.category,
          adjustments,
          subtitleStyle,
          audio: audioToSave,
          videoFx: {
            makeup: videoFx.makeup,
            background: videoFx.background,
            particles: videoFx.particles,
          },
          showSafeZone,
        });
        await refreshStylePresets();
        flashToast(`Saved style: ${meta.name}`);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Could not save style preset.');
      } finally {
        setSavingStylePreset(false);
      }
    },
    [adjustments, subtitleStyle, audio, videoFx, showSafeZone, refreshStylePresets, flashToast],
  );

  const handleDeleteStylePreset = useCallback(
    async (presetId: string) => {
      try {
        await deleteStylePreset(presetId);
        await refreshStylePresets();
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Could not delete style preset.');
      }
    },
    [refreshStylePresets],
  );

  const handleAddSpeedRamp = useCallback(
    (speed: number, label: string, muteAudio: boolean) => {
      if (!project) return;
      const start = selectedRange && clipSequence.length === 0
        ? Number(selectedRange.start.toFixed(2))
        : Number(currentTime.toFixed(2));
      const end = selectedRange && clipSequence.length === 0
        ? Number(selectedRange.end.toFixed(2))
        : Number(Math.min(project.duration, start + 5.0).toFixed(2));
      if (end - start < 0.1) return;
      const item: SpeedRampSegment = {
        id: `ramp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        label,
        start,
        end,
        speed,
        mute_audio: muteAudio,
        enabled: true,
      };
      setSpeedRamps((prev) => [...prev, item].sort((a, b) => a.start - b.start));
      flashToast(`Added ${label} (${start.toFixed(1)}s–${end.toFixed(1)}s)`);
    },
    [project, selectedRange, clipSequence.length, currentTime, flashToast],
  );

  const handleToggleZoomPickMode = useCallback((enabled: boolean, repickId?: string | null) => {
    setZoomPickMode(enabled);
    setRepickingZoomId(enabled ? repickId || null : null);
    if (enabled) {
      setEraseDrawMode(false);
      setWbPickMode(false);
    }
  }, []);

  const handleToggleWbPickMode = useCallback((enabled: boolean) => {
    setWbPickMode(enabled);
    if (enabled) {
      setEraseDrawMode(false);
      setZoomPickMode(false);
      setRepickingZoomId(null);
    }
  }, []);

  const handlePickZoomPoint = useCallback(
    (pt: NormPoint) => {
      if (!project) return;
      if (repickingZoomId) {
        setZoomCues((prev) =>
          prev.map((z) => (z.id === repickingZoomId ? { ...z, x: pt.x, y: pt.y } : z)),
        );
        setRepickingZoomId(null);
        setZoomPickMode(false);
        flashToast('Updated close-up zoom focus point');
        return;
      }

      const start = selectedRange && clipSequence.length === 0
        ? Number(selectedRange.start.toFixed(2))
        : Number(currentTime.toFixed(2));
      const end = selectedRange && clipSequence.length === 0
        ? Number(selectedRange.end.toFixed(2))
        : Number(Math.min(project.duration, start + 4.0).toFixed(2));
      const cue: ZoomCue = {
        id: `zoom_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        label: `Close-Up ${zoomCues.length + 1}`,
        start,
        end: end > start + 0.15 ? end : Math.min(project.duration, start + 2.0),
        x: pt.x,
        y: pt.y,
        scale: 1.75,
        ease_sec: 0.35,
        enabled: true,
      };
      setZoomCues((prev) => [...prev, cue].sort((a, b) => a.start - b.start));
      setZoomPickMode(false);
      flashToast(`Added ${cue.label} at (${Math.round(pt.x * 100)}%, ${Math.round(pt.y * 100)}%)`);
    },
    [project, repickingZoomId, selectedRange, clipSequence.length, currentTime, zoomCues.length, flashToast],
  );

  const handleAddProductTag = useCallback(
    (tag: Omit<ProductTagOverlay, 'id'>) => {
      const item: ProductTagOverlay = {
        ...tag,
        id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      };
      setProductTags((prev) => [...prev, item].sort((a, b) => a.start - b.start));
      flashToast(`Added product callout: ${item.brand ? `${item.brand} ` : ''}${item.product}`);
    },
    [flashToast],
  );

  const handleUploadPipImage = useCallback(
    async (file: File) => {
      if (!project) return;
      setErrorBanner(null);
      setUploadingPip(true);
      try {
        const res = await uploadPipImage(project.project_id, file);
        const start = selectedRange && clipSequence.length === 0
          ? Number(selectedRange.start.toFixed(2))
          : Number(currentTime.toFixed(2));
        const end = selectedRange && clipSequence.length === 0
          ? Number(selectedRange.end.toFixed(2))
          : Number(Math.min(project.duration, start + 5.0).toFixed(2));
        const item: PipOverlayItem = {
          id: res.id,
          label: file.name.replace(/\.[^/.]+$/, '').slice(0, 28) || 'Study Card',
          filename: res.filename,
          url: res.url,
          start,
          end: end > start + 0.15 ? end : Math.min(project.duration, start + 4.0),
          layout: 'card-tr',
          scale: 0.38,
          rounded: true,
          enabled: true,
        };
        setPipOverlays((prev) => [...prev, item].sort((a, b) => a.start - b.start));
        flashToast(`Added PiP overlay: ${item.label}`);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'PiP image upload failed.');
      } finally {
        setUploadingPip(false);
      }
    },
    [project, selectedRange, clipSequence.length, currentTime, flashToast],
  );

  const handleSaveVoiceover = useCallback(
    async (blob: Blob, startTime: number) => {
      if (!project) return;
      const label = `Voiceover ${voiceoverTracks.length + 1}`;
      const track = await uploadVoiceover(project.project_id, blob, startTime, label);
      setVoiceoverTracks((prev) => [...prev, track]);
      flashToast(`Saved ${track.label} (${track.duration.toFixed(1)}s)`);
    },
    [project, voiceoverTracks.length, flashToast],
  );

  const handleTranscribeVoiceover = useCallback(
    async (track: VoiceoverTrack) => {
      if (!project || transcribingVoId) return;
      setErrorBanner(null);
      setTranscribingVoId(track.id);
      try {
        const res = await transcribeVoiceover(project.project_id, {
          filename: track.filename,
          start_time: track.start_time,
          language: detectedLanguage,
          model_size: modelSize,
          engine: asrEngine,
          max_words_per_cue: subtitleStyle.max_words_per_line,
        });
        if (res.subtitles.length > 0) {
          setSubtitles((prev) => [...prev, ...res.subtitles].sort((a, b) => a.start - b.start));
          setSubtitleStyle((prev) => ({ ...prev, enabled: true }));
          flashToast(`Added ${res.subtitles.length} captions from ${track.label}`);
        } else {
          flashToast('No speech detected in voiceover.');
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Voiceover transcription failed.');
      } finally {
        setTranscribingVoId(null);
      }
    },
    [project, transcribingVoId, detectedLanguage, modelSize, asrEngine, subtitleStyle.max_words_per_line, setSubtitles, flashToast],
  );

  const handleStartVoiceoverPlayback = useCallback((muteVideoSpeakers: boolean) => {
    const vid = videoRef.current;
    if (!vid) return;
    if (muteVideoSpeakers) {
      voMutedVideoRef.current = !vid.muted;
      vid.muted = true;
    }
    vid.play().catch(() => {});
  }, []);

  const handleStopVoiceoverPlayback = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.pause();
    if (voMutedVideoRef.current) {
      vid.muted = false;
      voMutedVideoRef.current = false;
    }
  }, []);

  const handleSeek = useCallback(
    (time: number) => {
      const vid = videoRef.current;
      if (vid) vid.currentTime = time;
      setCurrentTime(time);
      setRemovalPreviewUrl(null);
      setFxPreviewUrl(null);
      if (clipSequence.length > 0) {
        const curr = clipSequence[activeSequenceIndex];
        const insideCurr =
          curr && time >= curr.source_start - 0.04 && time <= curr.source_end + 0.04;
        if (!insideCurr) {
          const matchIdx = clipSequence.findIndex(
            (c) => time >= c.source_start - 0.04 && time <= c.source_end + 0.04,
          );
          if (matchIdx !== -1) setActiveSequenceIndex(matchIdx);
        }
      }
    },
    [clipSequence, activeSequenceIndex],
  );

  const handleSelectSequenceClip = useCallback((index: number, startTime: number) => {
    setActiveSequenceIndex(index);
    const vid = videoRef.current;
    if (vid) vid.currentTime = startTime;
    setCurrentTime(startTime);
    setRemovalPreviewUrl(null);
    setFxPreviewUrl(null);
  }, []);

  const handleRestartFromStart = useCallback(() => {
    setLoopRange(null);
    setTempSkipRange(null);
  }, []);

  const handlePlayFromStartShortcut = useCallback(() => {
    const vid = videoRef.current;
    if (!vid || !project) return;
    setLoopRange(null);
    setTempSkipRange(null);
    setRemovalPreviewUrl(null);
    setFxPreviewUrl(null);
    if (clipSequence.length > 0) {
      const startT = clipSequence[0].source_start;
      setActiveSequenceIndex(0);
      vid.currentTime = startT;
      setCurrentTime(startT);
    } else {
      vid.currentTime = 0;
      setCurrentTime(0);
    }
    vid.play().catch(() => {});
  }, [project, clipSequence]);

  const handlePlaySegment = useCallback((seg: ManualSegment) => {
    const vid = videoRef.current;
    setLoopRange(null);
    setTempSkipRange(null);
    setRemovalPreviewUrl(null);
    setFxPreviewUrl(null);
    if (vid) {
      vid.currentTime = seg.start;
      vid.play().catch(() => {});
    }
    setCurrentTime(seg.start);
  }, []);

  const handleEditSegmentRange = useCallback(
    (seg: ManualSegment) => {
      setSelectedRange({ start: seg.start, end: seg.end });
      setSelectedSegmentId(null);
      handleSeek(seg.start);
      flashToast(
        `Editing clip (${formatTime(seg.start, true)}–${formatTime(seg.end, true)}) — drag amber edges to trim, or add Zoom, Speed Ramp, Tag, Cut, or Copy`,
      );
    },
    [handleSeek, flashToast],
  );

  const handleCutRange = useCallback(
    (range: TimeRange) => {
      if (!project) return;
      if (clipSequence.length > 0) {
        const slices = extractSlicesFromSequence(clipSequence, range.start, range.end, project.duration);
        if (slices.length === 0) return;
        setClipboard({
          mode: 'cut',
          start: range.start,
          end: range.end,
          slices,
          cutSeqRange: { start: range.start, end: range.end },
        });
        setSelectedRange(null);
        setSelectedSegmentId(null);
        flashToast(
          `Cut ${formatTime(range.start, true)}–${formatTime(range.end, true)} — move playhead & click Paste (Cmd+V) to move losslessly`,
        );
        return;
      }

      const start = naturalSnap
        ? snapEdgeToNaturalBoundary(range.start, 'start', words, silences, project.duration)
        : range.start;
      const end = naturalSnap
        ? snapEdgeToNaturalBoundary(range.end, 'end', words, silences, project.duration)
        : range.end;
      if (end - start < 0.05) return;
      setClipboard({
        mode: 'cut',
        start,
        end,
        slices: [{ source_start: start, source_end: end }],
        cutSeqRange: { start, end },
      });
      setSelectedRange(null);
      setSelectedSegmentId(null);
      flashToast(
        `Cut ${formatTime(start, true)}–${formatTime(end, true)} — move playhead & click Paste (Cmd+V) to move losslessly`,
      );
    },
    [project, clipSequence, naturalSnap, words, silences, flashToast],
  );

  const handleCopyRange = useCallback(
    (range: TimeRange) => {
      if (!project) return;
      if (clipSequence.length > 0) {
        const slices = extractSlicesFromSequence(clipSequence, range.start, range.end, project.duration);
        if (slices.length === 0) return;
        setClipboard({
          mode: 'copy',
          start: range.start,
          end: range.end,
          slices,
        });
        setSelectedRange(null);
        setSelectedSegmentId(null);
        flashToast(
          `Copied ${formatTime(range.start, true)}–${formatTime(range.end, true)} — move playhead & click Paste (Cmd+V) to duplicate losslessly`,
        );
        return;
      }

      const start = naturalSnap
        ? snapEdgeToNaturalBoundary(range.start, 'start', words, silences, project.duration)
        : range.start;
      const end = naturalSnap
        ? snapEdgeToNaturalBoundary(range.end, 'end', words, silences, project.duration)
        : range.end;
      if (end - start < 0.05) return;
      setClipboard({
        mode: 'copy',
        start,
        end,
        slices: [{ source_start: start, source_end: end }],
      });
      setSelectedRange(null);
      setSelectedSegmentId(null);
      flashToast(
        `Copied ${formatTime(start, true)}–${formatTime(end, true)} — move playhead & click Paste (Cmd+V) to duplicate losslessly`,
      );
    },
    [project, clipSequence, naturalSnap, words, silences, flashToast],
  );

  const handlePasteAtTime = useCallback(
    (seqTime: number) => {
      if (!project || !clipboard) return;
      const { nextSequence, insertedIndex } = pasteClipIntoSequence(
        clipSequence,
        clipboard,
        seqTime,
        project.duration,
      );
      setClipSequence(nextSequence);

      if (nextSequence[insertedIndex]) {
        setActiveSequenceIndex(insertedIndex);
        const startT = nextSequence[insertedIndex].source_start;
        const vid = videoRef.current;
        if (vid) vid.currentTime = startT;
        setCurrentTime(startT);
      }

      const modeLabel = clipboard.mode === 'cut' ? 'Moved' : 'Copied';
      flashToast(
        `${modeLabel} ${formatTime(clipboard.start, true)}–${formatTime(clipboard.end, true)} to ${formatTime(seqTime, true)} (lossless, Cmd+Z to undo)`,
      );
      if (clipboard.mode === 'cut') {
        setClipboard(null);
      }
    },
    [project, clipboard, clipSequence, setClipSequence, flashToast],
  );

  const handleMoveSequenceClip = useCallback(
    (index: number, delta: -1 | 1) => {
      const next = moveSequenceItem(clipSequence, index, delta);
      if (next !== clipSequence) {
        setClipSequence(next);
        setActiveSequenceIndex(Math.max(0, Math.min(next.length - 1, index + delta)));
      }
    },
    [clipSequence, setClipSequence],
  );

  const handleRemoveSequenceClip = useCallback(
    (id: string) => {
      const next = removeSequenceItem(clipSequence, id);
      setClipSequence(next);
      setActiveSequenceIndex((curr) => Math.max(0, Math.min(next.length - 1, curr)));
    },
    [clipSequence, setClipSequence],
  );

  const handleResetSequence = useCallback(() => {
    setClipSequence([]);
    setActiveSequenceIndex(0);
    setClipboard(null);
    setSelectedRange(null);
    flashToast('Restored original clip order');
  }, [setClipSequence, flashToast]);

  const handleSplitAtTime = useCallback(
    (rawTime: number) => {
      if (!project) return;
      if (clipSequence.length > 0) {
        setClipSequence(splitSequenceAtTime(clipSequence, rawTime));
        return;
      }
      const t = Number(rawTime.toFixed(3));
      if (t <= 0.1 || t >= project.duration - 0.1) return;
      const targetIdx = manualSegments.findIndex((s) => t > s.start + 0.1 && t < s.end - 0.1);
      if (targetIdx === -1) return;
      const seg = manualSegments[targetIdx];
      const left: ManualSegment = { id: `seg_${Date.now()}_a`, start: seg.start, end: t, deleted: seg.deleted };
      const right: ManualSegment = { id: `seg_${Date.now()}_b`, start: t, end: seg.end, deleted: seg.deleted };
      const updated = [...manualSegments];
      updated.splice(targetIdx, 1, left, right);
      setManualSegments(updated);
      setSelectedSegmentId(right.id);
    },
    [project, clipSequence, setClipSequence, manualSegments, setManualSegments],
  );

  const handleSplitAtPlayhead = useCallback(() => {
    handleSplitAtTime(effectiveTimelineTime);
  }, [handleSplitAtTime, effectiveTimelineTime]);

  const handleDeleteRange = useCallback(
    (range: TimeRange) => {
      if (!project) return;
      if (clipSequence.length > 0) {
        const nextSeq = removeSeqRangeFromSequence(clipSequence, range.start, range.end, project.duration);
        setClipSequence(nextSeq);
        setActiveSequenceIndex((curr) => Math.max(0, Math.min(nextSeq.length - 1, curr)));
        setSelectedRange(null);
        setSelectedSegmentId(null);
        return;
      }

      const start = naturalSnap
        ? snapEdgeToNaturalBoundary(range.start, 'start', words, silences, project.duration)
        : range.start;
      const end = naturalSnap
        ? snapEdgeToNaturalBoundary(range.end, 'end', words, silences, project.duration)
        : range.end;
      if (end - start < 0.05) return;
      setManualSegments(applyRangeCutToSegments(manualSegments, start, end, 'delete', project.duration));
      setSelectedRange(null);
      setSelectedSegmentId(null);
      setTempSkipRange(null);
      setLoopRange((prev) =>
        prev && Math.abs(prev.start - range.start) < 0.05 && Math.abs(prev.end - range.end) < 0.05
          ? null
          : prev,
      );
    },
    [project, clipSequence, setClipSequence, naturalSnap, words, silences, manualSegments, setManualSegments],
  );

  const handleKeepOnlyRange = useCallback(
    (range: TimeRange) => {
      if (!project) return;
      const start = naturalSnap
        ? snapEdgeToNaturalBoundary(range.start, 'start', words, silences, project.duration)
        : range.start;
      const end = naturalSnap
        ? snapEdgeToNaturalBoundary(range.end, 'end', words, silences, project.duration)
        : range.end;
      if (end - start < 0.05) return;
      setManualSegments(applyRangeCutToSegments(manualSegments, start, end, 'keep-only', project.duration));
      setSelectedRange(null);
      setSelectedSegmentId(null);
      setTempSkipRange(null);
      handleSeek(start);
    },
    [project, naturalSnap, words, silences, manualSegments, setManualSegments, handleSeek],
  );

  const handleTestCutRange = useCallback(
    (range: TimeRange) => {
      if (!project) return;
      const preRoll = Math.max(0, range.start - 1.5);
      setSkipCuts(true);
      setTempSkipRange(range);
      handleSeek(preRoll);
      const vid = videoRef.current;
      if (vid) {
        vid.currentTime = preRoll;
        vid.play().catch(() => {});
      }
    },
    [project, handleSeek],
  );

  const handleToggleRangeLoop = useCallback(() => {
    if (!project) return;
    if (loopRange) {
      setLoopRange(null);
      return;
    }

    let nextRange: TimeRange | null = null;
    if (selectedRange && selectedRange.end - selectedRange.start >= 0.1) {
      nextRange = { start: selectedRange.start, end: selectedRange.end };
    } else if (clipSequence.length === 0 && selectedSegmentId) {
      const seg = manualSegments.find((s) => s.id === selectedSegmentId);
      if (seg && seg.end - seg.start >= 0.1) {
        nextRange = { start: seg.start, end: seg.end };
      }
    }

    if (!nextRange) {
      const start = Number(Math.max(0, effectiveTimelineTime).toFixed(3));
      const end = Number(Math.min(effectiveTimelineDuration, start + 5).toFixed(3));
      if (end - start < 0.1) return;
      nextRange = { start, end };
    }

    setLoopRange(nextRange);
    setTempSkipRange(null);
    const vid = videoRef.current;
    if (clipSequence.length > 0) {
      const hit = sequenceTimeToSource(clipSequence, nextRange.start);
      if (hit) {
        setActiveSequenceIndex(hit.index);
        if (vid) {
          vid.currentTime = hit.sourceTime;
          vid.play().catch(() => {});
        }
        setCurrentTime(hit.sourceTime);
      }
    } else {
      if (vid) {
        vid.currentTime = nextRange.start;
        vid.play().catch(() => {});
      }
      setCurrentTime(nextRange.start);
    }
  }, [
    project,
    loopRange,
    selectedRange,
    selectedSegmentId,
    manualSegments,
    clipSequence,
    effectiveTimelineTime,
    effectiveTimelineDuration,
  ]);

  const handleToggleDeleteSegment = useCallback(
    (segId: string) => {
      setManualSegments((prev) =>
        prev.map((s) => (s.id === segId ? { ...s, deleted: !s.deleted } : s)),
      );
    },
    [setManualSegments],
  );

  const handleAutoCutFillers = useCallback(() => {
    const fillerWordsList = words.filter((w) => w.is_filler);
    if (fillerWordsList.length === 0) return;
    const allCut = fillerWordsList.every((w) => w.deleted);
    const nextDeleted = !allCut;
    const nextWords = words.map((w) => (w.is_filler ? { ...w, deleted: nextDeleted } : w));
    applyBatch({
      words: nextWords,
      subtitles: rebuildSubtitleCuesFromWords(nextWords, subtitleStyle.max_words_per_line),
    });
  }, [words, applyBatch, subtitleStyle.max_words_per_line]);

  const handleAutoCutRetakes = useCallback(() => {
    if (retakes.length === 0) return;
    const allCut = retakes.every((r) => r.deleted);
    const nextDeleted = !allCut;
    const allRetakeIds = new Set(retakes.flatMap((r) => r.word_ids));
    const nextWords = words.map((w) => (allRetakeIds.has(w.id) ? { ...w, deleted: nextDeleted } : w));
    applyBatch({
      words: nextWords,
      retakes: retakes.map((r) => ({ ...r, deleted: nextDeleted })),
      subtitles: rebuildSubtitleCuesFromWords(nextWords, subtitleStyle.max_words_per_line),
    });
  }, [retakes, words, applyBatch, subtitleStyle.max_words_per_line]);

  const handleAutoCutSilences = useCallback(() => {
    if (silences.length === 0) return;
    const allCut = silences.every((s) => s.deleted);
    const nextDeleted = !allCut;
    setSilences((prev) => prev.map((s) => ({ ...s, deleted: nextDeleted })));
  }, [silences, setSilences]);

  const handleUpdateStudioEffect = useCallback((id: string, patch: Partial<StudioEffectItem>) => {
    setVideoFx((prev) => ({
      ...prev,
      studio_effects: (prev.studio_effects || []).map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      ),
    }));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (project && (e.metaKey || e.ctrlKey)) {
        const k = e.key.toLowerCase();
        const hasTextSel = Boolean(window.getSelection()?.toString());
        if (k === 'x' && !hasTextSel) {
          if (selectedRange) {
            e.preventDefault();
            handleCutRange(selectedRange);
            return;
          }
          if (selectedSegmentId && clipSequence.length === 0) {
            const seg = manualSegments.find((s) => s.id === selectedSegmentId);
            if (seg) {
              e.preventDefault();
              handleCutRange({ start: seg.start, end: seg.end });
              return;
            }
          }
        } else if (k === 'c' && !hasTextSel) {
          if (selectedRange) {
            e.preventDefault();
            handleCopyRange(selectedRange);
            return;
          }
          if (selectedSegmentId && clipSequence.length === 0) {
            const seg = manualSegments.find((s) => s.id === selectedSegmentId);
            if (seg) {
              e.preventDefault();
              handleCopyRange({ start: seg.start, end: seg.end });
              return;
            }
          }
        } else if (k === 'v' && clipboard) {
          e.preventDefault();
          handlePasteAtTime(effectiveTimelineTime);
          return;
        }
      }

      if (e.key === 'Escape') {
        if (wbPickMode) {
          setWbPickMode(false);
          return;
        }
        if (zoomPickMode) {
          setZoomPickMode(false);
          setRepickingZoomId(null);
          return;
        }
        if (showTemplatesModal) {
          setShowTemplatesModal(false);
          return;
        }
        if (showGuideModal) {
          setShowGuideModal(false);
          return;
        }
        if (showStylesModal) {
          setShowStylesModal(false);
          return;
        }
        if (showDictionaryModal) {
          setShowDictionaryModal(false);
          return;
        }
        if (showBeforeAfterModal) {
          setShowBeforeAfterModal(false);
          return;
        }
      }

      if (!project) return;
      const frameStep = 1 / Math.max(24, Math.min(60, project.fps || 30));
      if (e.key === 'Home' || (e.key === '0' && !e.metaKey && !e.ctrlKey && !e.altKey)) {
        e.preventDefault();
        handlePlayFromStartShortcut();
      } else if (e.code === 'Space') {
        e.preventDefault();
        const vid = videoRef.current;
        if (!vid) return;
        if (vid.paused) vid.play().catch(() => {});
        else vid.pause();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextT = Math.max(0, effectiveTimelineTime - (e.shiftKey ? 1 : frameStep));
        if (clipSequence.length > 0) {
          const hit = sequenceTimeToSource(clipSequence, nextT);
          if (hit) handleSelectSequenceClip(hit.index, hit.sourceTime);
        } else {
          handleSeek(nextT);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const nextT = Math.min(effectiveTimelineDuration, effectiveTimelineTime + (e.shiftKey ? 1 : frameStep));
        if (clipSequence.length > 0) {
          const hit = sequenceTimeToSource(clipSequence, nextT);
          if (hit) handleSelectSequenceClip(hit.index, hit.sourceTime);
        } else {
          handleSeek(nextT);
        }
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault();
        const t = Number(effectiveTimelineTime.toFixed(3));
        setSelectedRange((prev) =>
          prev && t < prev.end - 0.1
            ? { start: t, end: prev.end }
            : { start: t, end: Math.min(effectiveTimelineDuration, Number((t + 2).toFixed(3))) },
        );
      } else if (e.key.toLowerCase() === 'o') {
        e.preventDefault();
        const t = Number(effectiveTimelineTime.toFixed(3));
        setSelectedRange((prev) =>
          prev && t > prev.start + 0.1
            ? { start: prev.start, end: t }
            : { start: Math.max(0, Number((t - 2).toFixed(3))), end: t },
        );
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedRange) {
          e.preventDefault();
          handleDeleteRange(selectedRange);
        } else if (selectedSegmentId && clipSequence.length === 0) {
          e.preventDefault();
          handleToggleDeleteSegment(selectedSegmentId);
        }
      } else if (e.key === 'Escape') {
        setSelectedRange(null);
        setSelectedSegmentId(null);
        setTempSkipRange(null);
        setLoopRange(null);
      } else if (e.key.toLowerCase() === 'l' && e.shiftKey) {
        e.preventDefault();
        setLoopPlayback((v) => !v);
      } else if (e.key.toLowerCase() === 'j') {
        const nextT = Math.max(0, effectiveTimelineTime - 5);
        if (clipSequence.length > 0) {
          const hit = sequenceTimeToSource(clipSequence, nextT);
          if (hit) handleSelectSequenceClip(hit.index, hit.sourceTime);
        } else {
          handleSeek(nextT);
        }
      } else if (e.key.toLowerCase() === 'l') {
        const nextT = Math.min(effectiveTimelineDuration, effectiveTimelineTime + 5);
        if (clipSequence.length > 0) {
          const hit = sequenceTimeToSource(clipSequence, nextT);
          if (hit) handleSelectSequenceClip(hit.index, hit.sourceTime);
        } else {
          handleSeek(nextT);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    project,
    effectiveTimelineTime,
    effectiveTimelineDuration,
    selectedRange,
    selectedSegmentId,
    manualSegments,
    clipSequence,
    clipboard,
    wbPickMode,
    zoomPickMode,
    showTemplatesModal,
    showGuideModal,
    showStylesModal,
    showDictionaryModal,
    showBeforeAfterModal,
    handlePlayFromStartShortcut,
    handleSeek,
    handleSelectSequenceClip,
    handleSplitAtPlayhead,
    handleDeleteRange,
    handleToggleDeleteSegment,
    handleCutRange,
    handleCopyRange,
    handlePasteAtTime,
    handleUndo,
    handleRedo,
  ]);

  const resetWorkspaceForMeta = (meta: ProjectMetadata) => {
    setProject(meta);
    setCurrentTime(0);
    setIsPlaying(false);
    setLoopPlayback(false);
    setLoopRange(null);
    setActiveTemplateId(null);
    preMaxQualityRef.current = null;
    resetEditable(meta.duration, buildInitialSegmentsFromMeta(meta));
    useEditorStore.temporal.getState().clear();
    setHighlights([]);
    setSplitParts([]);
    setReframeKeyframes([]);
    setReframeMeta(null);
    setRemovalPreviewUrl(null);
    setFxPreviewUrl(null);
    setEraseDrawMode(false);
    setZoomPickMode(false);
    setRepickingZoomId(null);
    setWbPickMode(false);
    setSpeedRamps([]);
    setZoomCues([]);
    setVoiceoverTracks([]);
    setWhiteBalance(DEFAULT_WHITE_BALANCE);
    setProductTags([]);
    setPipOverlays([]);
    setClipboard(null);
    setActiveSequenceIndex(0);
    setExportedSplitsResult(null);
    setExportResult(null);
    setDetectedLanguage(null);
    setEngineUsed(null);
    setVadUsed(null);
    setAdjustments(DEFAULT_ADJUSTMENTS);
    setAudio(DEFAULT_AUDIO);
    setVideoFx(DEFAULT_VIDEO_FX);
    setSubtitleStyle(DEFAULT_SUBTITLE_STYLE);
    setShowSafeZone(false);
    setRippleView(false);
    setSelectedSegmentId(null);
    setSelectedRange(null);
    setTempSkipRange(null);
  };

  const handleUploadFile = async (file: File) => {
    setErrorBanner(null);
    setUploading(true);
    setUploadProgress(0);
    try {
      const meta = await uploadVideo(file, (pct) => setUploadProgress(pct));
      resetWorkspaceForMeta(meta);
      if (pendingTemplate) {
        const queued = pendingTemplate;
        setPendingTemplate(null);
        handleApplyCapCutTemplate(queued, meta.duration);
      }
      refreshProjects();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleOpenSavedProject = async (projectId: string) => {
    setErrorBanner(null);
    try {
      const { meta, state } = await loadProject(projectId);
      skipNextAutoSaveRef.current = true;
      resetWorkspaceForMeta(meta);
      const fallbackSegs = buildInitialSegmentsFromMeta(meta) || [
        { id: 'seg_0', start: 0, end: meta.duration, deleted: false },
      ];
      if (state && typeof state === 'object') {
        const s = state as Record<string, unknown>;
        applyBatch({
          words: Array.isArray(s.words) ? (s.words as WordToken[]) : [],
          silences: Array.isArray(s.silences) ? (s.silences as SilenceGap[]) : [],
          retakes: Array.isArray(s.retakes) ? (s.retakes as RetakeGroup[]) : [],
          manualSegments:
            Array.isArray(s.manualSegments) && s.manualSegments.length > 0
              ? (s.manualSegments as ManualSegment[])
              : fallbackSegs,
          subtitles: Array.isArray(s.subtitles) ? (s.subtitles as SubtitleCue[]) : [],
          removalRegions: Array.isArray(s.removalRegions)
            ? (s.removalRegions as RemovalRegion[]).map((r) => ({
                ...r,
                clean_plate: r.clean_plate ?? false,
                temporal_stabilize: r.temporal_stabilize ?? true,
                smart_silhouette: r.smart_silhouette ?? false,
              }))
            : [],
          clipSequence: Array.isArray(s.clipSequence) ? (s.clipSequence as ClipSequenceItem[]) : [],
        });
        useEditorStore.temporal.getState().clear();
        if (s.subtitleStyle && typeof s.subtitleStyle === 'object') {
          setSubtitleStyle({ ...DEFAULT_SUBTITLE_STYLE, ...(s.subtitleStyle as Partial<SubtitleStyle>) });
        }
        if (s.adjustments && typeof s.adjustments === 'object') {
          setAdjustments({ ...DEFAULT_ADJUSTMENTS, ...(s.adjustments as Partial<VideoAdjustments>) });
        }
        if (s.audio && typeof s.audio === 'object') {
          setAudio({ ...DEFAULT_AUDIO, ...(s.audio as Partial<AudioSettings>) });
        }
        if (s.videoFx && typeof s.videoFx === 'object') {
          const vfx = s.videoFx as Partial<VideoFxSettings>;
          setVideoFx({
            makeup: { ...DEFAULT_VIDEO_FX.makeup, ...(vfx.makeup || {}) },
            background: { ...DEFAULT_VIDEO_FX.background, ...(vfx.background || {}) },
            particles: { ...DEFAULT_VIDEO_FX.particles, ...(vfx.particles || {}) },
            studio_effects: Array.isArray(vfx.studio_effects) ? vfx.studio_effects : [],
          });
        }
        if (Array.isArray(s.speedRamps)) setSpeedRamps(s.speedRamps as SpeedRampSegment[]);
        if (Array.isArray(s.zoomCues)) setZoomCues(s.zoomCues as ZoomCue[]);
        if (Array.isArray(s.voiceoverTracks)) setVoiceoverTracks(s.voiceoverTracks as VoiceoverTrack[]);
        if (s.whiteBalance && typeof s.whiteBalance === 'object') {
          setWhiteBalance({ ...DEFAULT_WHITE_BALANCE, ...(s.whiteBalance as Partial<WhiteBalanceSettings>) });
        }
        if (Array.isArray(s.productTags)) setProductTags(s.productTags as ProductTagOverlay[]);
        if (Array.isArray(s.pipOverlays)) setPipOverlays(s.pipOverlays as PipOverlayItem[]);
        if (typeof s.loopPlayback === 'boolean') setLoopPlayback(s.loopPlayback);
        if (typeof s.activeTemplateId === 'string') setActiveTemplateId(s.activeTemplateId);
        if (s.loopRange && typeof s.loopRange === 'object') {
          const lr = s.loopRange as TimeRange;
          if (typeof lr.start === 'number' && typeof lr.end === 'number' && lr.end > lr.start) {
            setLoopRange({ start: lr.start, end: lr.end });
          }
        }
        if (typeof s.detectedLanguage === 'string') setDetectedLanguage(s.detectedLanguage);
        if (typeof s.engineUsed === 'string') setEngineUsed(s.engineUsed);
        if (typeof s.vadUsed === 'string') setVadUsed(s.vadUsed);
        if (s.vadMode === 'silero' || s.vadMode === 'db') setVadMode(s.vadMode);
        if (typeof s.tightTimestamps === 'boolean') setTightTimestamps(s.tightTimestamps);
        if (typeof s.modelSize === 'string') setModelSize(s.modelSize as WhisperModelSize);
        if (typeof s.asrEngine === 'string') setAsrEngine(s.asrEngine as AsrEngine);
        if (Array.isArray(s.fillerWords)) setFillerWords(s.fillerWords as string[]);
        if (typeof s.silenceThresholdDb === 'number') setSilenceThresholdDb(s.silenceThresholdDb);
        if (typeof s.minSilenceDuration === 'number') setMinSilenceDuration(s.minSilenceDuration);
        if (typeof s.paddingSeconds === 'number') setPaddingSeconds(s.paddingSeconds);
        if (Array.isArray(s.highlights)) setHighlights(s.highlights as HighlightClip[]);
        if (Array.isArray(s.splitParts)) setSplitParts(s.splitParts as SplitPart[]);
        if (Array.isArray(s.reframeKeyframes)) setReframeKeyframes(s.reframeKeyframes as ReframeKeyframe[]);
        if (s.reframeMeta && typeof s.reframeMeta === 'object') {
          setReframeMeta(s.reframeMeta as { detector: string; faceHits: number });
        }
        if (typeof s.showSafeZone === 'boolean') setShowSafeZone(s.showSafeZone);
      }
      setSaveStatus('saved');
      setShowProjectsDrawer(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not open saved project.');
    }
  };

  const handleDeleteSavedProject = async (projectId: string) => {
    try {
      await deleteProject(projectId);
      if (project?.project_id === projectId) setProject(null);
      refreshProjects();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete project.');
    }
  };

  const handleCleanupProjectExports = async (projectId: string) => {
    try {
      await cleanupProjectExports(projectId);
      refreshProjects();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to clean up exports.');
    }
  };

  const handleRebuildPreview = async () => {
    if (!project || rebuildingPreview) return;
    setErrorBanner(null);
    setRebuildingPreview(true);
    try {
      const updated = await rebuildPreview(project.project_id);
      setProject(updated);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to rebuild browser preview.');
    } finally {
      setRebuildingPreview(false);
    }
  };

  const handleTranscribe = async (
    language: string | null,
    selectedModel: WhisperModelSize,
    engine: AsrEngine,
  ) => {
    if (!project) return;
    setErrorBanner(null);
    setIsTranscribing(true);
    setTranscribeProgress(null);
    try {
      const { job_id } = await startTranscribeJob(project.project_id, {
        language,
        model_size: selectedModel,
        engine,
        vad_mode: vadMode,
        tight_timestamps: tightTimestamps,
        filler_words: fillerWords,
        silence_threshold_db: silenceThresholdDb,
        min_silence_duration: minSilenceDuration,
        padding_seconds: paddingSeconds,
        max_words_per_cue: subtitleStyle.max_words_per_line,
      });
      const sub = subscribeJob<TranscribeResult>(job_id, (info) => setTranscribeProgress(info));
      cancelTranscribeRef.current = sub.cancel;
      const res = await sub.promise;
      setDetectedLanguage(res.language);
      setEngineUsed(res.engine_used);
      setVadUsed(res.vad_used);
      applyBatch({
        words: res.words,
        silences: res.silences,
        retakes: res.retakes || [],
        subtitles: res.subtitles,
      });
    } catch (err) {
      if (err instanceof Error && err.message !== 'CANCELLED') setErrorBanner(err.message);
    } finally {
      cancelTranscribeRef.current = null;
      setIsTranscribing(false);
      setTranscribeProgress(null);
    }
  };

  const handleRescanCuts = async () => {
    if (!project) return;
    setErrorBanner(null);
    setIsRescanning(true);
    try {
      const res = await detectCuts(project.project_id, {
        words,
        filler_words: fillerWords,
        vad_mode: vadMode,
        silence_threshold_db: silenceThresholdDb,
        min_silence_duration: minSilenceDuration,
        padding_seconds: paddingSeconds,
      });
      setVadUsed(res.vad_used);
      applyBatch({ words: res.words, silences: res.silences, retakes: res.retakes || [] });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Cut detection failed.');
    } finally {
      setIsRescanning(false);
    }
  };

  const handleToggleWordDelete = (wordId: string) => {
    const nextWords = words.map((w) => (w.id === wordId ? { ...w, deleted: !w.deleted } : w));
    applyBatch({
      words: nextWords,
      subtitles: rebuildSubtitleCuesFromWords(nextWords, subtitleStyle.max_words_per_line),
    });
  };

  const handleToggleSilenceDelete = (silenceId: string) => {
    setSilences((prev) => prev.map((s) => (s.id === silenceId ? { ...s, deleted: !s.deleted } : s)));
  };

  const handleUpdateSilenceRange = (silenceId: string, cutStart: number, cutEnd: number) => {
    setSilences((prev) =>
      prev.map((s) => (s.id === silenceId ? { ...s, cut_start: cutStart, cut_end: cutEnd } : s)),
    );
  };

  const handleToggleRetakeDelete = (retakeId: string) => {
    const target = retakes.find((r) => r.id === retakeId);
    if (!target) return;
    const nextDeleted = !target.deleted;
    const idSet = new Set(target.word_ids);
    const nextWords = words.map((w) => (idSet.has(w.id) ? { ...w, deleted: nextDeleted } : w));
    applyBatch({
      words: nextWords,
      retakes: retakes.map((r) => (r.id === retakeId ? { ...r, deleted: nextDeleted } : r)),
      subtitles: rebuildSubtitleCuesFromWords(nextWords, subtitleStyle.max_words_per_line),
    });
  };

  const handleRestoreAllCuts = () => {
    const restoredWords = words.map((w) => ({ ...w, deleted: false }));
    applyBatch({
      words: restoredWords,
      silences: silences.map((s) => ({ ...s, deleted: false })),
      retakes: retakes.map((r) => ({ ...r, deleted: false })),
      manualSegments: manualSegments.map((m) => ({ ...m, deleted: false })),
      subtitles:
        restoredWords.length > 0
          ? rebuildSubtitleCuesFromWords(restoredWords, subtitleStyle.max_words_per_line)
          : subtitles,
    });
  };

  const handleDownloadSubtitle = async (fmt: 'srt' | 'vtt') => {
    if (!project) return;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project.project_id)}/export-subtitles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format: fmt,
          cut_ranges: cutRanges,
          subtitles,
          speed: adjustments.speed,
          speed_ramps: speedRamps,
          clip_sequence: clipSequence,
        }),
      });
      if (!res.ok) throw new Error(`Subtitle export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `subtitles.${fmt}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Subtitle download failed.');
    }
  };

  const handleFindHighlights = async (cfg: { targetDuration: number; maxClips: number }) => {
    if (!project) return;
    setErrorBanner(null);
    setIsFindingHighlights(true);
    try {
      const res = await findHighlights(project.project_id, {
        words,
        silences,
        target_duration: cfg.targetDuration,
        min_duration: Math.max(10, Math.min(20, project.duration * 0.25)),
        max_duration: Math.max(30, cfg.targetDuration + 25),
        max_clips: cfg.maxClips,
      });
      setHighlights(res.highlights);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Highlight finder failed.');
    } finally {
      setIsFindingHighlights(false);
    }
  };

  const handleUseHighlightsAsSplits = (clips: HighlightClip[]) => {
    const mapped: SplitPart[] = clips.map((hl, idx) => ({
      id: `hl_part_${idx + 1}_${Date.now()}`,
      index: idx + 1,
      title: `Highlight_${idx + 1}_${hl.title.replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 22)}`,
      start: hl.start,
      end: hl.end,
      duration: hl.duration,
      effective_duration: hl.duration,
    }));
    setSplitParts(mapped);
    setExportedSplitsResult(null);
  };

  const handleGenerateSplitPlan = async (cfg: {
    mode: 'duration' | 'parts';
    targetDuration: number;
    numParts: number;
    smartSnap: boolean;
  }) => {
    if (!project) return;
    setErrorBanner(null);
    setIsGeneratingPlan(true);
    setExportedSplitsResult(null);
    try {
      const res = await generateSplitPlan(project.project_id, {
        mode: cfg.mode,
        target_duration: cfg.targetDuration,
        num_parts: cfg.numParts,
        smart_snap: cfg.smartSnap,
        snap_window: 10,
        cut_ranges: cutRanges,
        words,
        silences,
      });
      setSplitParts(res.parts);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Split plan failed.');
    } finally {
      setIsGeneratingPlan(false);
    }
  };

  const handleExportSplits = async (cfg: {
    applyEdits: boolean;
    burnSubtitles: boolean;
    resolution: ResolutionOption;
    parallelWorkers: number;
  }) => {
    if (!project || splitParts.length === 0) return;
    setErrorBanner(null);
    setIsExportingSplits(true);
    setSplitExportProgress(null);
    try {
      const { job_id } = await startExportSplitsJob(project.project_id, {
        parts: splitParts,
        apply_edits: cfg.applyEdits,
        cut_ranges: cutRanges,
        subtitles,
        subtitle_style: subtitleStyle,
        adjustments,
        audio,
        removal_regions: removalRegions,
        reframe_keyframes: reframeKeyframes,
        video_fx: videoFx,
        resolution: cfg.resolution,
        burn_subtitles: cfg.burnSubtitles,
        parallel_workers: cfg.parallelWorkers,
      });
      const sub = subscribeJob<ExportedSplitResult>(job_id, (info) => setSplitExportProgress(info));
      cancelSplitsRef.current = sub.cancel;
      const res = await sub.promise;
      setExportedSplitsResult(res);
      refreshProjects();
    } catch (err) {
      if (err instanceof Error && err.message !== 'CANCELLED') setErrorBanner(err.message);
    } finally {
      cancelSplitsRef.current = null;
      setIsExportingSplits(false);
      setSplitExportProgress(null);
    }
  };

  const handleExportVideo = async (cfg: {
    outputName: string;
    resolution: ResolutionOption;
    burnSubtitles: boolean;
  }) => {
    if (!project) return;
    setErrorBanner(null);
    setIsExporting(true);
    setExportProgress(null);
    try {
      const { job_id } = await startExportJobWithMotion(project.project_id, {
        cut_ranges: cutRanges,
        subtitles,
        subtitle_style: subtitleStyle,
        adjustments,
        audio,
        removal_regions: removalRegions,
        reframe_keyframes: reframeKeyframes,
        video_fx: videoFx,
        speed_ramps: speedRamps,
        zoom_cues: zoomCues,
        voiceover_tracks: voiceoverTracks,
        white_balance: whiteBalance,
        product_tags: productTags,
        pip_overlays: pipOverlays,
        clip_sequence: clipSequence,
        resolution: cfg.resolution,
        burn_subtitles: cfg.burnSubtitles,
        output_name: cfg.outputName,
      });
      const sub = subscribeJob<ExportVideoResult>(job_id, (info) => setExportProgress(info));
      cancelExportRef.current = sub.cancel;
      const res = await sub.promise;
      setExportResult(res);
      refreshProjects();
    } catch (err) {
      if (err instanceof Error && err.message !== 'CANCELLED') setErrorBanner(err.message);
    } finally {
      cancelExportRef.current = null;
      setIsExporting(false);
      setExportProgress(null);
    }
  };

  const handleApplyPreset = (preset: ExportPresetConfig) => {
    setAdjustments((prev) => ({
      ...prev,
      aspect_ratio: preset.aspect_ratio,
      export_preset: preset.id,
      reframe_mode: prev.reframe_mode === 'fit' ? 'crop' : prev.reframe_mode,
    }));
    setAudio((prev) => ({ ...prev, normalize: preset.normalize, target_lufs: preset.target_lufs }));
    setSubtitleStyle((prev) => ({ ...prev, position_y: preset.subtitle_position_y }));
    setShowSafeZone(preset.safe_zone);
  };

  const handleRunSmartReframe = async () => {
    if (!project) return;
    setErrorBanner(null);
    setIsTrackingReframe(true);
    try {
      const targetRatio = adjustments.aspect_ratio === 'original' ? '9:16' : adjustments.aspect_ratio;
      const res = await runSmartReframe(project.project_id, {
        aspect_ratio: targetRatio,
        high_precision: adjustments.high_precision_ai || adjustments.quality_tier === 'master',
      });
      setReframeKeyframes(res.keyframes);
      setReframeMeta({ detector: res.detector_used, faceHits: res.face_hits });
      setAdjustments((prev) => ({ ...prev, aspect_ratio: targetRatio, reframe_mode: 'smart' }));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Smart Auto-Reframe failed.');
    } finally {
      setIsTrackingReframe(false);
    }
  };

  const handleAddRemovalRegion = (points: NormPoint[]) => {
    if (!project) return;
    const reg: RemovalRegion = {
      id: `obj_${Date.now()}`,
      label: `Object ${removalRegions.length + 1}`,
      tool: eraseTool,
      points,
      brush_size: eraseBrushSize,
      start: 0,
      end: project.duration,
      method: eraseDefaultMethod,
      track_motion: false,
      clean_plate: false,
      temporal_stabilize: true,
      smart_silhouette: false,
      anchor_time: Number(currentTime.toFixed(2)),
      enabled: true,
    };
    setRemovalRegions((prev) => [...prev, reg]);
  };

  const handlePreviewRemovalFrame = async () => {
    if (!project || removalRegions.length === 0) return;
    setErrorBanner(null);
    setIsPreviewingRemoval(true);
    try {
      const res = await previewObjectRemoval(project.project_id, {
        timestamp: currentTime,
        regions: removalRegions,
      });
      setFxPreviewUrl(null);
      setRemovalPreviewUrl(res.preview_url);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not preview object removal.');
    } finally {
      setIsPreviewingRemoval(false);
    }
  };

  const handlePreviewFxFrame = async () => {
    if (!project) return;
    setErrorBanner(null);
    setIsPreviewingFx(true);
    try {
      const res = await previewVideoFx(project.project_id, {
        timestamp: currentTime,
        video_fx: videoFx,
      });
      setRemovalPreviewUrl(null);
      setFxPreviewUrl(res.preview_url);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not preview AI FX.');
    } finally {
      setIsPreviewingFx(false);
    }
  };

  const handleUploadMusic = async (file: File) => {
    if (!project) return;
    setErrorBanner(null);
    setUploadingMusic(true);
    try {
      const res = await uploadMusic(project.project_id, file);
      setAudio((prev) => ({
        ...prev,
        music_filename: res.music_filename,
        music_original_name: res.original_name,
      }));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Music upload failed.');
    } finally {
      setUploadingMusic(false);
    }
  };

  const openStitcher = (mode: StitchMode = 'full', files: File[] = [], clipDur = 1.0) => {
    setStitchMode(mode);
    setStitchClipDuration(clipDur);
    setPendingStitchFiles(files);
    setShowStitchModal(true);
  };

  const activeFramePreviewUrl = fxPreviewUrl || removalPreviewUrl;

  return (
    <div className="h-screen w-screen flex flex-col bg-studio-bg text-zinc-100 overflow-hidden">
      <IdleAutoCloseGuard
        isBusy={isStudioBusy}
        timeoutMinutes={20}
        warningSeconds={60}
        onBeforeAutoClose={handleFlushStateBeforeAutoClose}
      />

      <LiveAudioMixer
        projectId={project?.project_id || null}
        videoRef={videoRef}
        isPlaying={isPlaying}
        audio={audio}
        voiceoverTracks={voiceoverTracks}
        speedRamps={speedRamps}
      />

      <TopBar
        project={project}
        health={health}
        effectiveDuration={effectiveDuration}
        aspectRatio={adjustments.aspect_ratio}
        showSafeZone={showSafeZone}
        isMaxQuality={isMaxQuality}
        saveStatus={saveStatus}
        canUndo={pastCount > 0}
        canRedo={futureCount > 0}
        onAspectRatioChange={(ratio) =>
          setAdjustments((prev) => ({ ...prev, aspect_ratio: ratio, export_preset: 'custom' }))
        }
        onToggleSafeZone={() => setShowSafeZone((v) => !v)}
        onApplyMaxQuality={handleApplyMaxQuality}
        onOpenProjects={() => {
          refreshProjects();
          setShowProjectsDrawer(true);
        }}
        onOpenTemplates={() => setShowTemplatesModal(true)}
        onOpenStitch={() => openStitcher('full', [])}
        onOpenBeforeAfter={() => setShowBeforeAfterModal(true)}
        onOpenStyles={() => {
          refreshStylePresets();
          setShowStylesModal(true);
        }}
        onOpenDictionary={() => setShowDictionaryModal(true)}
        onOpenGuide={() => setShowGuideModal(true)}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onNewUpload={() => {
          setProject(null);
          setExportResult(null);
          setEraseDrawMode(false);
          setZoomPickMode(false);
          setWbPickMode(false);
          setSelectedRange(null);
          setClipboard(null);
        }}
        onOpenExport={() => {
          setExportResult(null);
          setShowExportModal(true);
        }}
      />

      {errorBanner && (
        <div className="bg-rose-500/15 border-b border-rose-500/40 px-4 py-2 flex items-center justify-between text-xs text-rose-200 shrink-0">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button onClick={() => setErrorBanner(null)} className="text-rose-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {infoToast && (
        <div className="bg-emerald-500/15 border-b border-emerald-500/35 px-4 py-1.5 flex items-center justify-between text-xs text-emerald-200 shrink-0">
          <div className="flex items-center gap-2">
            <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>{infoToast}</span>
          </div>
          <button onClick={() => setInfoToast(null)} className="text-emerald-300 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <VideoPreview
          project={project}
          uploading={uploading}
          uploadProgress={uploadProgress}
          rebuildingPreview={rebuildingPreview}
          pendingTemplateName={pendingTemplate?.name || null}
          currentTime={currentTime}
          isPlaying={isPlaying}
          loopPlayback={loopPlayback}
          loopRange={loopRange}
          skipCuts={skipCuts}
          showSafeZone={showSafeZone}
          cutRanges={cutRanges}
          clipSequence={clipSequence}
          activeSequenceIndex={activeSequenceIndex}
          tempSkipRange={tempSkipRange}
          subtitles={subtitles}
          subtitleStyle={subtitleStyle}
          adjustments={adjustments}
          audio={audio}
          studioEffects={videoFx.studio_effects || []}
          speedRamps={speedRamps}
          zoomCues={zoomCues}
          zoomPickMode={zoomPickMode}
          whiteBalance={whiteBalance}
          wbPickMode={wbPickMode}
          productTags={productTags}
          pipOverlays={pipOverlays}
          reframeKeyframes={reframeKeyframes}
          eraseDrawMode={eraseDrawMode}
          eraseTool={eraseTool}
          eraseBrushSize={eraseBrushSize}
          removalRegions={removalRegions}
          removalPreviewUrl={activeFramePreviewUrl}
          onChangeActiveSequenceIndex={setActiveSequenceIndex}
          onAddRemovalRegion={handleAddRemovalRegion}
          onClearRemovalPreview={() => {
            setRemovalPreviewUrl(null);
            setFxPreviewUrl(null);
          }}
          onClearTempSkipRange={() => setTempSkipRange(null)}
          onClearPendingTemplate={() => setPendingTemplate(null)}
          onRestartFromStart={handleRestartFromStart}
          onExitEraseDrawMode={() => setEraseDrawMode(false)}
          onPickZoomPoint={handlePickZoomPoint}
          onExitZoomPickMode={() => {
            setZoomPickMode(false);
            setRepickingZoomId(null);
          }}
          onPickWhiteBalance={(wb) => {
            setWhiteBalance(wb);
            setWbPickMode(false);
            flashToast('White balance neutralized to Daylight');
          }}
          onExitWbPickMode={() => setWbPickMode(false)}
          onUploadFile={handleUploadFile}
          onStitchFiles={(files, mode = 'full') => openStitcher(mode, files, 1.0)}
          onOpenStitchModal={(mode = 'full') => openStitcher(mode, [], 1.0)}
          onOpenTemplatesModal={() => setShowTemplatesModal(true)}
          onRebuildPreview={handleRebuildPreview}
          onTimeUpdate={setCurrentTime}
          onPlayStateChange={setIsPlaying}
          onToggleLoopPlayback={() => setLoopPlayback((v) => !v)}
          onToggleRangeLoop={handleToggleRangeLoop}
          onToggleSkipCuts={() => setSkipCuts((v) => !v)}
          onSplitAtPlayhead={handleSplitAtPlayhead}
          videoRef={videoRef}
        />

        <aside className="w-[385px] xl:w-[420px] shrink-0 border-l border-studio-border bg-studio-panel flex flex-col min-h-0">
          <div className="grid grid-cols-7 border-b border-studio-border shrink-0">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id !== 'erase') setEraseDrawMode(false);
                  if (tab.id !== 'adjust') {
                    setZoomPickMode(false);
                    setRepickingZoomId(null);
                    setWbPickMode(false);
                  }
                }}
                className={`py-2.5 flex flex-col items-center justify-center gap-1 text-[10px] font-medium border-b-2 transition ${
                  activeTab === tab.id
                    ? 'border-cyan-400 text-cyan-400 bg-studio-elevated/50'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            {activeTab === 'smart-cut' && (
              <SmartCutTab
                hasProject={Boolean(project)}
                mlxAvailable={Boolean(health?.mlx_whisper)}
                parakeetAvailable={Boolean(health?.parakeet_mlx)}
                sileroAvailable={Boolean(health?.silero_vad)}
                isTranscribing={isTranscribing}
                transcribeProgress={transcribeProgress}
                isRescanning={isRescanning}
                detectedLanguage={detectedLanguage}
                engineUsed={engineUsed}
                vadUsed={vadUsed}
                vadMode={vadMode}
                tightTimestamps={tightTimestamps}
                modelSize={modelSize}
                asrEngine={asrEngine}
                words={words}
                silences={silences}
                retakes={retakes}
                fillerWords={fillerWords}
                silenceThresholdDb={silenceThresholdDb}
                minSilenceDuration={minSilenceDuration}
                paddingSeconds={paddingSeconds}
                cutStyle={adjustments.cut_style}
                cutCrossfadeMs={adjustments.cut_crossfade_ms}
                minKeepDuration={adjustments.min_keep_duration}
                currentTime={currentTime}
                onChangeVadMode={setVadMode}
                onChangeTightTimestamps={setTightTimestamps}
                onChangeModelSize={setModelSize}
                onChangeAsrEngine={setAsrEngine}
                onChangeFillerWords={setFillerWords}
                onChangeSilenceConfig={(cfg) => {
                  if (cfg.thresholdDb !== undefined) setSilenceThresholdDb(cfg.thresholdDb);
                  if (cfg.minDuration !== undefined) setMinSilenceDuration(cfg.minDuration);
                  if (cfg.padding !== undefined) setPaddingSeconds(cfg.padding);
                }}
                onChangeCutFlow={(cfg) => setAdjustments((prev) => ({ ...prev, ...cfg }))}
                onTranscribe={handleTranscribe}
                onCancelTranscribe={() => cancelTranscribeRef.current?.()}
                onRescanCuts={handleRescanCuts}
                onToggleWordDelete={handleToggleWordDelete}
                onToggleSilenceDelete={handleToggleSilenceDelete}
                onToggleRetakeDelete={handleToggleRetakeDelete}
                onAutoCutFillers={handleAutoCutFillers}
                onAutoCutSilences={handleAutoCutSilences}
                onAutoCutRetakes={handleAutoCutRetakes}
                onRestoreAll={handleRestoreAllCuts}
                onSeek={handleSeek}
              />
            )}

            {activeTab === 'subtitles' && (
              <SubtitlesTab
                hasProject={Boolean(project)}
                subtitles={subtitles}
                style={subtitleStyle}
                currentTime={currentTime}
                onChangeStyle={(patch) => setSubtitleStyle((prev) => ({ ...prev, ...patch }))}
                onRechunkWords={(maxWords) => {
                  if (words.length > 0) setSubtitles(rebuildSubtitleCuesFromWords(words, maxWords));
                }}
                onUpdateCueText={(cueId, text) => {
                  setSubtitles((prev) =>
                    prev.map((c) => (c.id === cueId ? { ...c, text, words: [] } : c)),
                  );
                }}
                onDeleteCue={(cueId) => setSubtitles((prev) => prev.filter((c) => c.id !== cueId))}
                onAddManualCue={() => {
                  if (!project) return;
                  const start = Number(currentTime.toFixed(2));
                  const end = Math.min(project.duration, Number((start + 2.5).toFixed(2)));
                  setSubtitles((prev) =>
                    [...prev, { id: `cue_${Date.now()}`, start, end, text: 'New caption text', words: [] }].sort(
                      (a, b) => a.start - b.start,
                    ),
                  );
                }}
                onDownloadSubtitle={handleDownloadSubtitle}
                onSeek={handleSeek}
              />
            )}

            {activeTab === 'split' && (
              <SplitTab
                hasProject={Boolean(project)}
                duration={project?.duration || 0}
                splitParts={splitParts}
                highlights={highlights}
                isFindingHighlights={isFindingHighlights}
                isGeneratingPlan={isGeneratingPlan}
                isExportingSplits={isExportingSplits}
                splitExportProgress={splitExportProgress}
                exportedResult={exportedSplitsResult}
                onFindHighlights={handleFindHighlights}
                onUseHighlightsAsSplits={handleUseHighlightsAsSplits}
                onGeneratePlan={handleGenerateSplitPlan}
                onUpdatePart={(id, patch) =>
                  setSplitParts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))
                }
                onDeletePart={(id) => setSplitParts((prev) => prev.filter((p) => p.id !== id))}
                onExportSplits={handleExportSplits}
                onCancelExportSplits={() => cancelSplitsRef.current?.()}
                onSeek={handleSeek}
              />
            )}

            {activeTab === 'fx' && (
              <FxTab
                hasProject={Boolean(project)}
                duration={project?.duration || 0}
                currentTime={currentTime}
                mediapipeAvailable={Boolean(health?.mediapipe)}
                frei0rAvailable={Boolean(health?.frei0r_available)}
                videoFx={videoFx}
                isPreviewing={isPreviewingFx}
                hasPreviewImage={Boolean(fxPreviewUrl)}
                onChange={(next) => {
                  setVideoFx(next);
                  setFxPreviewUrl(null);
                }}
                onPreviewFrame={handlePreviewFxFrame}
                onClearPreview={() => setFxPreviewUrl(null)}
              />
            )}

            {activeTab === 'erase' && (
              <ObjectEraseTab
                hasProject={Boolean(project)}
                duration={project?.duration || 0}
                currentTime={currentTime}
                opencvAvailable={Boolean(health?.opencv)}
                lamaAvailable={Boolean(health?.lama_inpainting)}
                drawMode={eraseDrawMode}
                activeTool={eraseTool}
                brushSize={eraseBrushSize}
                defaultMethod={eraseDefaultMethod}
                regions={removalRegions}
                isPreviewing={isPreviewingRemoval}
                hasPreviewImage={Boolean(removalPreviewUrl)}
                onToggleDrawMode={(enabled) => {
                  setEraseDrawMode(enabled);
                  if (enabled) {
                    setZoomPickMode(false);
                    setRepickingZoomId(null);
                    setWbPickMode(false);
                  }
                }}
                onChangeTool={setEraseTool}
                onChangeBrushSize={setEraseBrushSize}
                onChangeDefaultMethod={setEraseDefaultMethod}
                onUpdateRegion={(id, patch) => {
                  setRemovalRegions((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
                  setRemovalPreviewUrl(null);
                }}
                onDeleteRegion={(id) => {
                  setRemovalRegions((prev) => prev.filter((r) => r.id !== id));
                  setRemovalPreviewUrl(null);
                }}
                onClearAll={() => {
                  setRemovalRegions([]);
                  setRemovalPreviewUrl(null);
                }}
                onPreviewFrame={handlePreviewRemovalFrame}
                onClearPreview={() => setRemovalPreviewUrl(null)}
              />
            )}

            {activeTab === 'adjust' && (
              <AdjustTab
                hasProject={Boolean(project)}
                isHdr={Boolean(project?.is_hdr)}
                duration={project?.duration || 0}
                currentTime={currentTime}
                selectedRange={clipSequence.length === 0 ? selectedRange : null}
                hardwareEncoder={health?.hardware_encoder || null}
                adjustments={adjustments}
                reframeKeyframes={reframeKeyframes}
                reframeMeta={reframeMeta}
                isTrackingReframe={isTrackingReframe}
                speedRamps={speedRamps}
                zoomCues={zoomCues}
                zoomPickMode={zoomPickMode}
                repickingZoomId={repickingZoomId}
                whiteBalance={whiteBalance}
                wbPickMode={wbPickMode}
                productTags={productTags}
                pipOverlays={pipOverlays}
                uploadingPip={uploadingPip}
                onChange={(patch) => setAdjustments((prev) => ({ ...prev, ...patch }))}
                onApplyPreset={handleApplyPreset}
                onRunSmartReframe={handleRunSmartReframe}
                onAddSpeedRamp={handleAddSpeedRamp}
                onUpdateSpeedRamp={(id, patch) =>
                  setSpeedRamps((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
                }
                onDeleteSpeedRamp={(id) => setSpeedRamps((prev) => prev.filter((r) => r.id !== id))}
                onToggleZoomPickMode={handleToggleZoomPickMode}
                onUpdateZoomCue={(id, patch) =>
                  setZoomCues((prev) => prev.map((z) => (z.id === id ? { ...z, ...patch } : z)))
                }
                onDeleteZoomCue={(id) => setZoomCues((prev) => prev.filter((z) => z.id !== id))}
                onChangeWhiteBalance={setWhiteBalance}
                onToggleWbPickMode={handleToggleWbPickMode}
                onAddProductTag={handleAddProductTag}
                onUpdateProductTag={(id, patch) =>
                  setProductTags((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
                }
                onDeleteProductTag={(id) => setProductTags((prev) => prev.filter((t) => t.id !== id))}
                onUploadPipImage={handleUploadPipImage}
                onUpdatePipOverlay={(id, patch) =>
                  setPipOverlays((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))
                }
                onDeletePipOverlay={(id) => setPipOverlays((prev) => prev.filter((p) => p.id !== id))}
                onSeek={handleSeek}
              />
            )}

            {activeTab === 'audio' && (
              <AudioTab
                hasProject={Boolean(project)}
                currentTime={currentTime}
                noisereduceAvailable={Boolean(health?.noisereduce)}
                deepfilterAvailable={Boolean(health?.deepfilternet)}
                audio={audio}
                uploadingMusic={uploadingMusic}
                voiceoverTracks={voiceoverTracks}
                transcribingVoId={transcribingVoId}
                onChange={(patch) => setAudio((prev) => ({ ...prev, ...patch }))}
                onUploadMusic={handleUploadMusic}
                onSaveVoiceover={handleSaveVoiceover}
                onUpdateVoiceover={(id, patch) =>
                  setVoiceoverTracks((prev) => prev.map((v) => (v.id === id ? { ...v, ...patch } : v)))
                }
                onDeleteVoiceover={(id) =>
                  setVoiceoverTracks((prev) => prev.filter((v) => v.id !== id))
                }
                onTranscribeVoiceover={handleTranscribeVoiceover}
                onStartVoiceoverPlayback={handleStartVoiceoverPlayback}
                onStopVoiceoverPlayback={handleStopVoiceoverPlayback}
              />
            )}
          </div>
        </aside>
      </div>

      {project && (
        <>
          <ClipSequenceTrack
            clipSequence={clipSequence}
            activeIndex={activeSequenceIndex}
            clipboard={clipboard}
            currentTime={effectiveTimelineTime}
            onSelectClip={handleSelectSequenceClip}
            onMoveClip={handleMoveSequenceClip}
            onRemoveClip={handleRemoveSequenceClip}
            onPasteAtPlayhead={() => handlePasteAtTime(effectiveTimelineTime)}
            onClearClipboard={() => setClipboard(null)}
            onResetSequence={handleResetSequence}
          />
          <Timeline
            project={project}
            currentTime={currentTime}
            manualSegments={manualSegments}
            selectedSegmentId={selectedSegmentId}
            selectedRange={selectedRange}
            clipboard={clipboard}
            clipSequence={clipSequence}
            activeSequenceIndex={activeSequenceIndex}
            naturalSnap={naturalSnap}
            rippleView={rippleView}
            cutRanges={cutRanges}
            silences={silences}
            subtitles={subtitles}
            studioEffects={videoFx.studio_effects || []}
            removalRegions={removalRegions}
            splitParts={splitParts}
            onSeek={handleSeek}
            onSeekSequence={handleSelectSequenceClip}
            onSelectSegment={setSelectedSegmentId}
            onPlaySegment={handlePlaySegment}
            onEditSegmentRange={handleEditSegmentRange}
            onMoveSequenceClip={handleMoveSequenceClip}
            onRemoveSequenceClip={handleRemoveSequenceClip}
            onChangeSelectedRange={setSelectedRange}
            onToggleNaturalSnap={() => setNaturalSnap((v) => !v)}
            onToggleRippleView={() => setRippleView((v) => !v)}
            onSplitAtPlayhead={handleSplitAtPlayhead}
            onSplitAtTime={handleSplitAtTime}
            onDeleteRange={handleDeleteRange}
            onKeepOnlyRange={handleKeepOnlyRange}
            onTestCutRange={handleTestCutRange}
            onCutRange={handleCutRange}
            onCopyRange={handleCopyRange}
            onPasteAtTime={handlePasteAtTime}
            onToggleDeleteSegment={handleToggleDeleteSegment}
            onUpdateSilenceRange={handleUpdateSilenceRange}
            onToggleSilenceDelete={handleToggleSilenceDelete}
            onUpdateStudioEffect={handleUpdateStudioEffect}
            onUpdateRemovalRegion={(id, patch) =>
              setRemovalRegions((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
            }
            onRestoreAllCuts={handleRestoreAllCuts}
          />
          <MotionTimelineStrip
            duration={project.duration}
            currentTime={currentTime}
            speedRamps={speedRamps}
            zoomCues={zoomCues}
            voiceoverTracks={voiceoverTracks}
            productTags={productTags}
            pipOverlays={pipOverlays}
            onSeek={handleSeek}
            onUpdateSpeedRamp={(id, patch) =>
              setSpeedRamps((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
            }
            onUpdateZoomCue={(id, patch) =>
              setZoomCues((prev) => prev.map((z) => (z.id === id ? { ...z, ...patch } : z)))
            }
            onUpdateVoiceover={(id, patch) =>
              setVoiceoverTracks((prev) => prev.map((v) => (v.id === id ? { ...v, ...patch } : v)))
            }
            onUpdateProductTag={(id, patch) =>
              setProductTags((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
            }
            onUpdatePipOverlay={(id, patch) =>
              setPipOverlays((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))
            }
          />
        </>
      )}

      {/* Persistent Bottom Version & Status Bar */}
      <footer className="h-6 shrink-0 border-t border-studio-border bg-studio-panel/95 px-3 flex items-center justify-between text-[10px] text-zinc-400 select-none">
        <span className="truncate">
          CapCut Studio · 100% Local &amp; Watermark-Free · Auto-closes after 20m idle
        </span>
        <span className="font-mono text-cyan-300 font-semibold shrink-0">
          Version {APP_VERSION}
        </span>
      </footer>

      <RecentProjectsDrawer
        open={showProjectsDrawer}
        loading={loadingProjects}
        projects={recentProjects}
        activeProjectId={project?.project_id || null}
        onClose={() => setShowProjectsDrawer(false)}
        onRefresh={refreshProjects}
        onOpenProject={handleOpenSavedProject}
        onDeleteProject={handleDeleteSavedProject}
        onCleanupExports={handleCleanupProjectExports}
      />

      <CapCutTemplatesModal
        open={showTemplatesModal}
        hasProject={Boolean(project)}
        activeTemplateId={activeTemplateId}
        onClose={() => setShowTemplatesModal(false)}
        onApplyToCurrentVideo={(tpl) => handleApplyCapCutTemplate(tpl)}
        onUseWithSingleVideo={(tpl) => {
          setPendingTemplate(tpl);
          setShowTemplatesModal(false);
          flashToast(`Selected template "${tpl.name}" — drop or browse a video to apply automatically`);
        }}
        onUseWithOneSecMontage={(tpl) => {
          setPendingTemplate(tpl);
          setShowTemplatesModal(false);
          openStitcher('montage', [], tpl.recommendedMontageSec || 1.0);
        }}
      />

      <StitchModal
        open={showStitchModal}
        initialFiles={pendingStitchFiles}
        initialMode={stitchMode}
        initialClipDuration={stitchClipDuration}
        pendingTemplateName={pendingTemplate?.name || null}
        onClose={() => {
          setShowStitchModal(false);
          setPendingStitchFiles([]);
        }}
        onComplete={(meta) => {
          setShowStitchModal(false);
          setPendingStitchFiles([]);
          resetWorkspaceForMeta(meta);
          const clipCount = (meta as ProjectMetadataWithSegments).stitched_segments?.length || 0;
          if (pendingTemplate) {
            const queued = pendingTemplate;
            setPendingTemplate(null);
            handleApplyCapCutTemplate(queued, meta.duration);
          } else if (clipCount > 1) {
            flashToast(
              `Loaded ${clipCount} selectable clips (${meta.duration.toFixed(1)}s) — click any #1–#${clipCount} clip on the timeline to edit or delete it`,
            );
          } else {
            flashToast(`Created & opened: ${meta.filename} (${meta.duration.toFixed(1)}s)`);
          }
          refreshProjects();
        }}
      />

      <BeforeAfterModal
        open={showBeforeAfterModal}
        project={project}
        currentTime={currentTime}
        onClose={() => setShowBeforeAfterModal(false)}
      />

      <StylePresetsModal
        open={showStylesModal}
        hasProject={Boolean(project)}
        customPresets={customStylePresets}
        savingPreset={savingStylePreset}
        onClose={() => setShowStylesModal(false)}
        onApplyPreset={handleApplyStylePreset}
        onSaveCurrentStyle={handleSaveCurrentStylePreset}
        onDeletePreset={handleDeleteStylePreset}
      />

      <DictionaryModal
        open={showDictionaryModal}
        hasCaptions={words.length > 0 || subtitles.length > 0}
        words={words}
        subtitles={subtitles}
        onClose={() => setShowDictionaryModal(false)}
        onApplyCorrected={(nextWords, nextSubs, count) => {
          applyBatch({ words: nextWords, subtitles: nextSubs });
          if (count > 0) flashToast(`Spell-boosted ${count} term(s) in captions`);
        }}
      />

      <GuideModal open={showGuideModal} onClose={() => setShowGuideModal(false)} />

      {showExportModal && project && (
        <ExportModal
          project={project}
          health={health}
          effectiveDuration={effectiveDuration}
          cutCount={cutRanges.length}
          subtitleCount={subtitles.length}
          removalCount={removalRegions.filter((r) => r.enabled).length}
          subtitleStyle={subtitleStyle}
          adjustments={adjustments}
          isExporting={isExporting}
          exportProgress={exportProgress}
          result={exportResult}
          onClose={() => setShowExportModal(false)}
          onApplyPreset={handleApplyPreset}
          onApplyMaxQuality={handleApplyMaxQuality}
          onChangeAdjustments={(patch) => setAdjustments((prev) => ({ ...prev, ...patch }))}
          onExport={handleExportVideo}
          onCancelExport={() => cancelExportRef.current?.()}
        />
      )}
    </div>
  );
}
