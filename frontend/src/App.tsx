import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Music,
  Scissors,
  Sliders,
  Sparkles,
  Subtitles,
  X,
} from 'lucide-react';
import {
  checkHealth,
  detectCuts,
  downloadSubtitles,
  exportSplits,
  exportVideo,
  generateSplitPlan,
  rebuildPreview,
  transcribeProject,
  uploadMusic,
  uploadVideo,
} from './api/client';
import { AdjustTab } from './components/AdjustTab';
import { AudioTab } from './components/AudioTab';
import { ExportModal } from './components/ExportModal';
import { SmartCutTab } from './components/SmartCutTab';
import { SplitTab } from './components/SplitTab';
import { SubtitlesTab } from './components/SubtitlesTab';
import { Timeline } from './components/Timeline';
import { TopBar } from './components/TopBar';
import { VideoPreview } from './components/VideoPreview';
import {
  AudioSettings,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_AUDIO,
  DEFAULT_FILLER_WORDS,
  DEFAULT_SUBTITLE_STYLE,
  ExportedSplitResult,
  ExportVideoResult,
  InspectorTab,
  ManualSegment,
  ProjectMetadata,
  ResolutionOption,
  SilenceGap,
  SplitPart,
  SubtitleCue,
  SubtitleStyle,
  VideoAdjustments,
  WordToken,
} from './types/editor';
import {
  collectAllCutRanges,
  computeEffectiveDuration,
  rebuildSubtitleCuesFromWords,
} from './utils/time';

interface HistorySnapshot {
  words: WordToken[];
  silences: SilenceGap[];
  manualSegments: ManualSegment[];
  subtitles: SubtitleCue[];
}

const TABS: Array<{ id: InspectorTab; label: string; icon: React.ReactNode }> = [
  { id: 'smart-cut', label: 'Smart Cut', icon: <Sparkles className="w-3.5 h-3.5" /> },
  { id: 'subtitles', label: 'Subtitles', icon: <Subtitles className="w-3.5 h-3.5" /> },
  { id: 'split', label: 'Split', icon: <Scissors className="w-3.5 h-3.5" /> },
  { id: 'adjust', label: 'Adjust', icon: <Sliders className="w-3.5 h-3.5" /> },
  { id: 'audio', label: 'Audio', icon: <Music className="w-3.5 h-3.5" /> },
];

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);

  const [project, setProject] = useState<ProjectMetadata | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [rebuildingPreview, setRebuildingPreview] = useState(false);
  const [uploadingMusic, setUploadingMusic] = useState(false);
  const [activeTab, setActiveTab] = useState<InspectorTab>('smart-cut');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Playback state
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [skipCuts, setSkipCuts] = useState(true);

  // Editing state
  const [words, setWords] = useState<WordToken[]>([]);
  const [silences, setSilences] = useState<SilenceGap[]>([]);
  const [manualSegments, setManualSegments] = useState<ManualSegment[]>([]);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [subtitles, setSubtitles] = useState<SubtitleCue[]>([]);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);
  const [adjustments, setAdjustments] = useState<VideoAdjustments>(DEFAULT_ADJUSTMENTS);
  const [audio, setAudio] = useState<AudioSettings>(DEFAULT_AUDIO);

  // Smart Cut settings
  const [detectedLanguage, setDetectedLanguage] = useState<string | null>(null);
  const [fillerWords, setFillerWords] = useState<string[]>(DEFAULT_FILLER_WORDS);
  const [silenceThresholdDb, setSilenceThresholdDb] = useState(-35);
  const [minSilenceDuration, setMinSilenceDuration] = useState(0.55);
  const [paddingSeconds, setPaddingSeconds] = useState(0.14);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isRescanning, setIsRescanning] = useState(false);

  // Split state
  const [splitParts, setSplitParts] = useState<SplitPart[]>([]);
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [isExportingSplits, setIsExportingSplits] = useState(false);
  const [exportedSplitsResult, setExportedSplitsResult] = useState<ExportedSplitResult | null>(null);

  // Export modal state
  const [showExportModal, setShowExportModal] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportResult, setExportResult] = useState<ExportVideoResult | null>(null);

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);

  // Verify backend & FFmpeg availability on mount
  useEffect(() => {
    checkHealth()
      .then((res) => {
        if (!res.ffmpeg) {
          setErrorBanner('FFmpeg was not detected by the backend. Install it with: brew install ffmpeg');
        }
      })
      .catch(() => {
        setErrorBanner(
          'Backend API is not responding on http://localhost:8000. Check your ./start.sh terminal output.',
        );
      });
  }, []);

  const pushHistory = useCallback(() => {
    setUndoStack((prev) => [
      ...prev.slice(-29),
      { words, silences, manualSegments, subtitles },
    ]);
    setRedoStack([]);
  }, [words, silences, manualSegments, subtitles]);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, { words, silences, manualSegments, subtitles }]);
      setWords(last.words);
      setSilences(last.silences);
      setManualSegments(last.manualSegments);
      setSubtitles(last.subtitles);
      return prev.slice(0, -1);
    });
  }, [words, silences, manualSegments, subtitles]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u, { words, silences, manualSegments, subtitles }]);
      setWords(next.words);
      setSilences(next.silences);
      setManualSegments(next.manualSegments);
      setSubtitles(next.subtitles);
      return prev.slice(0, -1);
    });
  }, [words, silences, manualSegments, subtitles]);

  const cutRanges = useMemo(
    () => collectAllCutRanges(words, silences, manualSegments, adjustments.min_keep_duration),
    [words, silences, manualSegments, adjustments.min_keep_duration],
  );

  const effectiveDuration = useMemo(() => {
    if (!project) return 0;
    return computeEffectiveDuration(project.duration, cutRanges, adjustments.speed);
  }, [project, cutRanges, adjustments.speed]);

  const handleSeek = useCallback((time: number) => {
    const vid = videoRef.current;
    if (vid) {
      vid.currentTime = time;
    }
    setCurrentTime(time);
  }, []);

  const handleSplitAtPlayhead = useCallback(() => {
    if (!project) return;
    const t = Number(currentTime.toFixed(3));
    if (t <= 0.1 || t >= project.duration - 0.1) return;

    const targetIdx = manualSegments.findIndex((s) => t > s.start + 0.1 && t < s.end - 0.1);
    if (targetIdx === -1) return;

    pushHistory();
    const seg = manualSegments[targetIdx];
    const left: ManualSegment = { id: `seg_${Date.now()}_a`, start: seg.start, end: t, deleted: seg.deleted };
    const right: ManualSegment = { id: `seg_${Date.now()}_b`, start: t, end: seg.end, deleted: seg.deleted };
    const updated = [...manualSegments];
    updated.splice(targetIdx, 1, left, right);
    setManualSegments(updated);
    setSelectedSegmentId(right.id);
  }, [project, currentTime, manualSegments, pushHistory]);

  // Global keyboard shortcuts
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

      if (!project) return;
      if (e.code === 'Space') {
        e.preventDefault();
        const vid = videoRef.current;
        if (!vid) return;
        if (vid.paused) vid.play().catch(() => {});
        else vid.pause();
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.key.toLowerCase() === 'j') {
        handleSeek(Math.max(0, currentTime - 5));
      } else if (e.key.toLowerCase() === 'l') {
        handleSeek(Math.min(project.duration, currentTime + 5));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [project, currentTime, handleSeek, handleSplitAtPlayhead, handleUndo, handleRedo]);

  const handleUploadFile = async (file: File) => {
    setErrorBanner(null);
    setUploading(true);
    setUploadProgress(0);
    try {
      const meta = await uploadVideo(file, (pct) => setUploadProgress(pct));
      setProject(meta);
      setCurrentTime(0);
      setIsPlaying(false);
      setWords([]);
      setSilences([]);
      setSubtitles([]);
      setSplitParts([]);
      setExportedSplitsResult(null);
      setExportResult(null);
      setDetectedLanguage(null);
      setUndoStack([]);
      setRedoStack([]);
      setAdjustments(DEFAULT_ADJUSTMENTS);
      setAudio(DEFAULT_AUDIO);
      setManualSegments([{ id: 'seg_0', start: 0, end: meta.duration, deleted: false }]);
      setSelectedSegmentId(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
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
    modelSize: 'tiny' | 'base' | 'small' | 'medium',
  ) => {
    if (!project) return;
    setErrorBanner(null);
    setIsTranscribing(true);
    try {
      const res = await transcribeProject(project.project_id, {
        language,
        model_size: modelSize,
        filler_words: fillerWords,
        silence_threshold_db: silenceThresholdDb,
        min_silence_duration: minSilenceDuration,
        padding_seconds: paddingSeconds,
        max_words_per_cue: subtitleStyle.max_words_per_line,
      });
      pushHistory();
      setDetectedLanguage(res.language);
      setWords(res.words);
      setSilences(res.silences);
      setSubtitles(res.subtitles);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Transcription failed.');
    } finally {
      setIsTranscribing(false);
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
        silence_threshold_db: silenceThresholdDb,
        min_silence_duration: minSilenceDuration,
        padding_seconds: paddingSeconds,
      });
      pushHistory();
      setWords(res.words);
      setSilences(res.silences);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Cut detection failed.');
    } finally {
      setIsRescanning(false);
    }
  };

  const handleToggleWordDelete = (wordId: string) => {
    pushHistory();
    const nextWords = words.map((w) => (w.id === wordId ? { ...w, deleted: !w.deleted } : w));
    setWords(nextWords);
    setSubtitles(rebuildSubtitleCuesFromWords(nextWords, subtitleStyle.max_words_per_line));
  };

  const handleToggleSilenceDelete = (silenceId: string) => {
    pushHistory();
    setSilences((prev) => prev.map((s) => (s.id === silenceId ? { ...s, deleted: !s.deleted } : s)));
  };

  const handleAutoCutFillers = () => {
    pushHistory();
    const nextWords = words.map((w) => (w.is_filler ? { ...w, deleted: true } : w));
    setWords(nextWords);
    setSubtitles(rebuildSubtitleCuesFromWords(nextWords, subtitleStyle.max_words_per_line));
  };

  const handleAutoCutSilences = () => {
    pushHistory();
    setSilences((prev) => prev.map((s) => ({ ...s, deleted: true })));
  };

  const handleRestoreAllCuts = () => {
    pushHistory();
    const restoredWords = words.map((w) => ({ ...w, deleted: false }));
    setWords(restoredWords);
    setSilences((prev) => prev.map((s) => ({ ...s, deleted: false })));
    setManualSegments((prev) => prev.map((m) => ({ ...m, deleted: false })));
    if (restoredWords.length > 0) {
      setSubtitles(rebuildSubtitleCuesFromWords(restoredWords, subtitleStyle.max_words_per_line));
    }
  };

  const handleToggleDeleteSegment = (segId: string) => {
    pushHistory();
    setManualSegments((prev) =>
      prev.map((s) => (s.id === segId ? { ...s, deleted: !s.deleted } : s)),
    );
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
  }) => {
    if (!project || splitParts.length === 0) return;
    setErrorBanner(null);
    setIsExportingSplits(true);
    try {
      const res = await exportSplits(project.project_id, {
        parts: splitParts,
        apply_edits: cfg.applyEdits,
        cut_ranges: cutRanges,
        subtitles,
        subtitle_style: subtitleStyle,
        adjustments,
        audio,
        resolution: cfg.resolution,
        burn_subtitles: cfg.burnSubtitles,
      });
      setExportedSplitsResult(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Batch split export failed.');
    } finally {
      setIsExportingSplits(false);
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
    try {
      const res = await exportVideo(project.project_id, {
        cut_ranges: cutRanges,
        subtitles,
        subtitle_style: subtitleStyle,
        adjustments,
        audio,
        resolution: cfg.resolution,
        burn_subtitles: cfg.burnSubtitles,
        output_name: cfg.outputName,
      });
      setExportResult(res);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setIsExporting(false);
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

  return (
    <div className="h-screen w-screen flex flex-col bg-studio-bg text-zinc-100 overflow-hidden">
      <TopBar
        project={project}
        effectiveDuration={effectiveDuration}
        aspectRatio={adjustments.aspect_ratio}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        onAspectRatioChange={(ratio) => setAdjustments((prev) => ({ ...prev, aspect_ratio: ratio }))}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onNewUpload={() => {
          setProject(null);
          setExportResult(null);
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

      {/* Main Workspace: Preview + Right Inspector */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <VideoPreview
          project={project}
          uploading={uploading}
          uploadProgress={uploadProgress}
          rebuildingPreview={rebuildingPreview}
          currentTime={currentTime}
          isPlaying={isPlaying}
          skipCuts={skipCuts}
          cutRanges={cutRanges}
          subtitles={subtitles}
          subtitleStyle={subtitleStyle}
          adjustments={adjustments}
          audio={audio}
          onUploadFile={handleUploadFile}
          onRebuildPreview={handleRebuildPreview}
          onTimeUpdate={setCurrentTime}
          onPlayStateChange={setIsPlaying}
          onToggleSkipCuts={() => setSkipCuts((v) => !v)}
          onSplitAtPlayhead={handleSplitAtPlayhead}
          videoRef={videoRef}
        />

        {/* Right Inspector Panel */}
        <aside className="w-[360px] xl:w-[400px] shrink-0 border-l border-studio-border bg-studio-panel flex flex-col min-h-0">
          <div className="grid grid-cols-5 border-b border-studio-border shrink-0">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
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
                isTranscribing={isTranscribing}
                isRescanning={isRescanning}
                detectedLanguage={detectedLanguage}
                words={words}
                silences={silences}
                fillerWords={fillerWords}
                silenceThresholdDb={silenceThresholdDb}
                minSilenceDuration={minSilenceDuration}
                paddingSeconds={paddingSeconds}
                cutStyle={adjustments.cut_style}
                cutCrossfadeMs={adjustments.cut_crossfade_ms}
                minKeepDuration={adjustments.min_keep_duration}
                currentTime={currentTime}
                onChangeFillerWords={setFillerWords}
                onChangeSilenceConfig={(cfg) => {
                  if (cfg.thresholdDb !== undefined) setSilenceThresholdDb(cfg.thresholdDb);
                  if (cfg.minDuration !== undefined) setMinSilenceDuration(cfg.minDuration);
                  if (cfg.padding !== undefined) setPaddingSeconds(cfg.padding);
                }}
                onChangeCutFlow={(cfg) =>
                  setAdjustments((prev) => ({
                    ...prev,
                    ...cfg,
                  }))
                }
                onTranscribe={handleTranscribe}
                onRescanCuts={handleRescanCuts}
                onToggleWordDelete={handleToggleWordDelete}
                onToggleSilenceDelete={handleToggleSilenceDelete}
                onAutoCutFillers={handleAutoCutFillers}
                onAutoCutSilences={handleAutoCutSilences}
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
                  if (words.length > 0) {
                    setSubtitles(rebuildSubtitleCuesFromWords(words, maxWords));
                  }
                }}
                onUpdateCueText={(cueId, text) => {
                  setSubtitles((prev) =>
                    prev.map((c) => (c.id === cueId ? { ...c, text, words: [] } : c)),
                  );
                }}
                onDeleteCue={(cueId) => {
                  pushHistory();
                  setSubtitles((prev) => prev.filter((c) => c.id !== cueId));
                }}
                onAddManualCue={() => {
                  if (!project) return;
                  pushHistory();
                  const start = Number(currentTime.toFixed(2));
                  const end = Math.min(project.duration, Number((start + 2.5).toFixed(2)));
                  const newCue: SubtitleCue = {
                    id: `cue_${Date.now()}`,
                    start,
                    end,
                    text: 'New caption text',
                    words: [],
                  };
                  setSubtitles((prev) => [...prev, newCue].sort((a, b) => a.start - b.start));
                }}
                onDownloadSubtitle={(fmt) => {
                  if (!project) return;
                  downloadSubtitles(project.project_id, {
                    format: fmt,
                    cut_ranges: cutRanges,
                    subtitles,
                    speed: adjustments.speed,
                  }).catch((err) => setErrorBanner(err.message));
                }}
                onSeek={handleSeek}
              />
            )}

            {activeTab === 'split' && (
              <SplitTab
                hasProject={Boolean(project)}
                duration={project?.duration || 0}
                splitParts={splitParts}
                isGeneratingPlan={isGeneratingPlan}
                isExportingSplits={isExportingSplits}
                exportedResult={exportedSplitsResult}
                onGeneratePlan={handleGenerateSplitPlan}
                onUpdatePart={(id, patch) =>
                  setSplitParts((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)))
                }
                onDeletePart={(id) => setSplitParts((prev) => prev.filter((p) => p.id !== id))}
                onExportSplits={handleExportSplits}
                onSeek={handleSeek}
              />
            )}

            {activeTab === 'adjust' && (
              <AdjustTab
                hasProject={Boolean(project)}
                adjustments={adjustments}
                onChange={(patch) => setAdjustments((prev) => ({ ...prev, ...patch }))}
              />
            )}

            {activeTab === 'audio' && (
              <AudioTab
                hasProject={Boolean(project)}
                audio={audio}
                uploadingMusic={uploadingMusic}
                onChange={(patch) => setAudio((prev) => ({ ...prev, ...patch }))}
                onUploadMusic={handleUploadMusic}
              />
            )}
          </div>
        </aside>
      </div>

      {/* Bottom NLE Multi-Track Timeline */}
      {project && (
        <Timeline
          project={project}
          currentTime={currentTime}
          manualSegments={manualSegments}
          selectedSegmentId={selectedSegmentId}
          cutRanges={cutRanges}
          silences={silences}
          subtitles={subtitles}
          splitParts={splitParts}
          onSeek={handleSeek}
          onSelectSegment={setSelectedSegmentId}
          onSplitAtPlayhead={handleSplitAtPlayhead}
          onToggleDeleteSegment={handleToggleDeleteSegment}
          onRestoreAllCuts={handleRestoreAllCuts}
        />
      )}

      {/* Export Modal */}
      {showExportModal && project && (
        <ExportModal
          project={project}
          effectiveDuration={effectiveDuration}
          cutCount={cutRanges.length}
          subtitleCount={subtitles.length}
          subtitleStyle={subtitleStyle}
          adjustments={adjustments}
          isExporting={isExporting}
          result={exportResult}
          onClose={() => setShowExportModal(false)}
          onExport={handleExportVideo}
        />
      )}
    </div>
  );
}
