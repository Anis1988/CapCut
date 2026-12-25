import React, { useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Check,
  Loader2,
  Plus,
  RefreshCw,
  Repeat2,
  RotateCcw,
  Scissors,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import {
  AsrEngine,
  CutStyle,
  JobProgress,
  RetakeGroup,
  SilenceGap,
  VadMode,
  WhisperModelSize,
  WordToken,
} from '../types/editor';
import { formatTime } from '../utils/time';

interface SmartCutTabProps {
  hasProject: boolean;
  mlxAvailable: boolean;
  parakeetAvailable: boolean;
  sileroAvailable: boolean;
  isTranscribing: boolean;
  transcribeProgress: JobProgress | null;
  isRescanning: boolean;
  detectedLanguage: string | null;
  engineUsed: string | null;
  vadUsed: string | null;
  vadMode: VadMode;
  tightTimestamps: boolean;
  modelSize: WhisperModelSize;
  asrEngine: AsrEngine;
  words: WordToken[];
  silences: SilenceGap[];
  retakes: RetakeGroup[];
  fillerWords: string[];
  silenceThresholdDb: number;
  minSilenceDuration: number;
  paddingSeconds: number;
  cutStyle: CutStyle;
  cutCrossfadeMs: number;
  minKeepDuration: number;
  currentTime: number;
  onChangeVadMode: (mode: VadMode) => void;
  onChangeTightTimestamps: (enabled: boolean) => void;
  onChangeModelSize: (size: WhisperModelSize) => void;
  onChangeAsrEngine: (engine: AsrEngine) => void;
  onChangeFillerWords: (list: string[]) => void;
  onChangeSilenceConfig: (cfg: {
    thresholdDb?: number;
    minDuration?: number;
    padding?: number;
  }) => void;
  onChangeCutFlow: (cfg: {
    cut_style?: CutStyle;
    cut_crossfade_ms?: number;
    min_keep_duration?: number;
  }) => void;
  onTranscribe: (
    language: string | null,
    modelSize: WhisperModelSize,
    engine: AsrEngine,
  ) => void;
  onCancelTranscribe: () => void;
  onRescanCuts: () => void;
  onToggleWordDelete: (wordId: string) => void;
  onToggleSilenceDelete: (silenceId: string) => void;
  onToggleRetakeDelete: (retakeId: string) => void;
  onAutoCutFillers: () => void;
  onAutoCutSilences: () => void;
  onAutoCutRetakes: () => void;
  onRestoreAll: () => void;
  onSeek: (time: number) => void;
}

const CUT_STYLES: Array<{ id: CutStyle; label: string; desc: string }> = [
  { id: 'seamless', label: 'Seamless Audio', desc: 'Zero-click J/L blend' },
  { id: 'dissolve', label: 'Smooth Blend', desc: 'Soft video + audio glide' },
  { id: 'hard', label: 'Crisp Jump', desc: 'Instant fast cut' },
];

type TranscriptToken =
  | { kind: 'word'; start: number; word: WordToken }
  | { kind: 'silence'; start: number; silence: SilenceGap };

export const SmartCutTab: React.FC<SmartCutTabProps> = ({
  hasProject,
  mlxAvailable,
  parakeetAvailable,
  sileroAvailable,
  isTranscribing,
  transcribeProgress,
  isRescanning,
  detectedLanguage,
  engineUsed,
  vadUsed,
  vadMode,
  tightTimestamps,
  modelSize,
  asrEngine,
  words,
  silences,
  retakes,
  fillerWords,
  silenceThresholdDb,
  minSilenceDuration,
  paddingSeconds,
  cutStyle,
  cutCrossfadeMs,
  minKeepDuration,
  currentTime,
  onChangeVadMode,
  onChangeTightTimestamps,
  onChangeModelSize,
  onChangeAsrEngine,
  onChangeFillerWords,
  onChangeSilenceConfig,
  onChangeCutFlow,
  onTranscribe,
  onCancelTranscribe,
  onRescanCuts,
  onToggleWordDelete,
  onToggleSilenceDelete,
  onToggleRetakeDelete,
  onAutoCutFillers,
  onAutoCutSilences,
  onAutoCutRetakes,
  onRestoreAll,
  onSeek,
}) => {
  const [language, setLanguage] = useState<string>('auto');
  const [newFiller, setNewFiller] = useState('');
  const transcriptParentRef = useRef<HTMLDivElement>(null);

  const fillerCount = useMemo(() => words.filter((w) => w.is_filler).length, [words]);
  const deletedFillers = useMemo(() => words.filter((w) => w.is_filler && w.deleted).length, [words]);
  const deletedSilences = useMemo(() => silences.filter((s) => s.deleted).length, [silences]);
  const deletedRetakes = useMemo(() => retakes.filter((r) => r.deleted).length, [retakes]);

  const allFillersCut = fillerCount > 0 && deletedFillers === fillerCount;
  const allRetakesCut = retakes.length > 0 && deletedRetakes === retakes.length;
  const allSilencesCut = silences.length > 0 && deletedSilences === silences.length;

  const addFiller = () => {
    const cleaned = newFiller.trim().toLowerCase();
    if (!cleaned || fillerWords.includes(cleaned)) {
      setNewFiller('');
      return;
    }
    onChangeFillerWords([...fillerWords, cleaned]);
    setNewFiller('');
  };

  const tokenRows = useMemo(() => {
    const items: TranscriptToken[] = [
      ...words.map((word) => ({ kind: 'word' as const, start: word.start, word })),
      ...silences.map((silence) => ({ kind: 'silence' as const, start: silence.start, silence })),
    ];
    items.sort((a, b) => a.start - b.start);

    const rows: TranscriptToken[][] = [];
    let currentRow: TranscriptToken[] = [];
    let charBudget = 0;

    for (const item of items) {
      const len = item.kind === 'silence' ? 8 : Math.max(3, item.word.text.length + 2);
      if (currentRow.length > 0 && (charBudget + len > 42 || currentRow.length >= 6)) {
        rows.push(currentRow);
        currentRow = [];
        charBudget = 0;
      }
      currentRow.push(item);
      charBudget += len;
    }
    if (currentRow.length > 0) rows.push(currentRow);
    return rows;
  }, [words, silences]);

  const rowVirtualizer = useVirtualizer({
    count: tokenRows.length,
    getScrollElement: () => transcriptParentRef.current,
    estimateSize: () => 28,
    overscan: 10,
  });

  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video to enable Whisper Large-v3-Turbo / Parakeet GPU transcription, Waveform-Locked timestamps, Silero Neural VAD silence detection, filler removal (“hmm”, “hein”), and auto-retake removal.
      </div>
    );
  }

  const isParakeetForced = asrEngine === 'parakeet' && parakeetAvailable;

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      {/* Transcription Controls */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            AI Transcription
          </div>
          <div className="flex items-center gap-1">
            {detectedLanguage && (
              <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                {detectedLanguage}
              </span>
            )}
            {engineUsed && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 truncate max-w-[125px]">
                {engineUsed}
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <div>
            <label className="text-[10px] text-zinc-400 block mb-1">Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full bg-studio-panel border border-studio-border rounded-lg px-1.5 py-1.5 text-[11px] text-zinc-200"
            >
              <option value="auto">Auto</option>
              <option value="en">English</option>
              <option value="fr">French</option>
              <option value="ar">Arabic</option>
              <option value="es">Spanish</option>
              <option value="de">German</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] text-zinc-400 block mb-1">Whisper Model</label>
            <select
              value={modelSize}
              disabled={isParakeetForced}
              onChange={(e) => onChangeModelSize(e.target.value as WhisperModelSize)}
              className="w-full bg-studio-panel border border-studio-border rounded-lg px-1.5 py-1.5 text-[11px] text-zinc-200 disabled:opacity-45"
            >
              <option value="tiny">Tiny</option>
              <option value="base">Base</option>
              <option value="small">Small</option>
              <option value="medium">Medium</option>
              <option value="large-v3-turbo">Large-v3-Turbo</option>
              <option value="large-v3">Large-v3 (Max)</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] text-zinc-400 block mb-1">Engine</label>
            <select
              value={asrEngine}
              onChange={(e) => onChangeAsrEngine(e.target.value as AsrEngine)}
              className="w-full bg-studio-panel border border-studio-border rounded-lg px-1.5 py-1.5 text-[11px] text-zinc-200"
            >
              <option value="auto">
                {mlxAvailable ? 'Auto (Apple GPU)' : 'Auto (CPU)'}
              </option>
              {parakeetAvailable && <option value="parakeet">Parakeet MLX</option>}
              {mlxAvailable && <option value="mlx">MLX Whisper</option>}
              <option value="faster-whisper">faster-whisper</option>
            </select>
          </div>
        </div>

        <label className="flex items-center justify-between px-2 py-1 rounded-lg bg-studio-panel border border-studio-border text-[10px] text-zinc-300 cursor-pointer">
          <span>Waveform-Locked Tight Word Timestamps (Crisp Cuts & Karaoke)</span>
          <input
            type="checkbox"
            checked={tightTimestamps}
            onChange={(e) => onChangeTightTimestamps(e.target.checked)}
            className="accent-emerald-400"
          />
        </label>

        {isTranscribing ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-cyan-300 font-medium flex items-center gap-1.5 truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                {transcribeProgress?.stage || 'Transcribing...'}
              </span>
              <span className="font-mono text-zinc-300 shrink-0">
                {Math.round(transcribeProgress?.progress || 0)}%
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-studio-panel overflow-hidden border border-studio-border">
              <div
                style={{ width: `${Math.max(4, transcribeProgress?.progress || 4)}%` }}
                className="h-full bg-cyan-400 transition-all duration-200"
              />
            </div>
            <div className="flex items-center justify-between text-[10px] text-zinc-400">
              <span className="truncate">{transcribeProgress?.message || 'Analyzing audio...'}</span>
              <button
                onClick={onCancelTranscribe}
                className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 flex items-center gap-1 shrink-0"
              >
                <Square className="w-2.5 h-2.5 fill-current" /> Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => onTranscribe(language === 'auto' ? null : language, modelSize, asrEngine)}
            className="w-full py-2 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-2 transition"
          >
            <Sparkles className="w-4 h-4" />
            {words.length > 0 ? 'Re-Transcribe Video' : 'Transcribe & Detect Fillers / Retakes'}
          </button>
        )}
      </div>

      {/* Bulk Toggle Cut Actions */}
      {(words.length > 0 || silences.length > 0) && (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              aria-pressed={allFillersCut}
              onClick={onAutoCutFillers}
              title={allFillersCut ? 'Click to keep all filler words' : 'Click to cut all filler words'}
              className={`py-2 px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 transition ${
                allFillersCut
                  ? 'bg-amber-400/25 text-amber-100 border-amber-300 ring-1 ring-amber-300/60 shadow-sm'
                  : deletedFillers > 0
                  ? 'bg-amber-500/15 text-amber-200 border-amber-500/50'
                  : 'bg-studio-panel/80 hover:bg-amber-500/15 text-amber-300 border-amber-500/30'
              }`}
            >
              <span className="flex items-center gap-1">
                {allFillersCut ? <Check className="w-3 h-3 text-amber-200" /> : <Scissors className="w-3 h-3" />}
                Fillers
              </span>
              <span className="text-[10px] opacity-90">
                {allFillersCut ? `Cut (${fillerCount})` : `${deletedFillers}/${fillerCount} cut`}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={allRetakesCut}
              onClick={onAutoCutRetakes}
              title={allRetakesCut ? 'Click to keep all retakes' : 'Click to cut all retakes'}
              className={`py-2 px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 transition ${
                allRetakesCut
                  ? 'bg-purple-400/25 text-purple-100 border-purple-300 ring-1 ring-purple-300/60 shadow-sm'
                  : deletedRetakes > 0
                  ? 'bg-purple-500/15 text-purple-200 border-purple-500/50'
                  : 'bg-studio-panel/80 hover:bg-purple-500/15 text-purple-300 border-purple-500/30'
              }`}
            >
              <span className="flex items-center gap-1">
                {allRetakesCut ? <Check className="w-3 h-3 text-purple-200" /> : <Repeat2 className="w-3 h-3" />}
                Retakes
              </span>
              <span className="text-[10px] opacity-90">
                {allRetakesCut ? `Cut (${retakes.length})` : `${deletedRetakes}/${retakes.length} cut`}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={allSilencesCut}
              onClick={onAutoCutSilences}
              title={allSilencesCut ? 'Click to keep all silences' : 'Click to cut all silences'}
              className={`py-2 px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 transition ${
                allSilencesCut
                  ? 'bg-rose-400/25 text-rose-100 border-rose-300 ring-1 ring-rose-300/60 shadow-sm'
                  : deletedSilences > 0
                  ? 'bg-rose-500/15 text-rose-200 border-rose-500/50'
                  : 'bg-studio-panel/80 hover:bg-rose-500/15 text-rose-300 border-rose-500/30'
              }`}
            >
              <span className="flex items-center gap-1">
                {allSilencesCut ? <Check className="w-3 h-3 text-rose-200" /> : <Scissors className="w-3 h-3" />}
                Silences
              </span>
              <span className="text-[10px] opacity-90">
                {allSilencesCut ? `Cut (${silences.length})` : `${deletedSilences}/${silences.length} cut`}
              </span>
            </button>
          </div>

          {(deletedFillers > 0 || deletedSilences > 0 || deletedRetakes > 0) && (
            <button
              onClick={onRestoreAll}
              className="w-full py-1.5 rounded-lg bg-studio-elevated hover:bg-zinc-800 text-zinc-300 border border-studio-border text-[11px] flex items-center justify-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore All ({deletedFillers} fillers · {deletedRetakes} retakes · {deletedSilences} gaps)
            </button>
          )}
        </div>
      )}

      {/* Auto-Retakes / Repeated Sentences Inspector */}
      {retakes.length > 0 && (
        <div className="p-3 rounded-xl bg-studio-bg border border-purple-500/30 space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-purple-200 flex items-center gap-1.5">
              <Repeat2 className="w-3.5 h-3.5 text-purple-400" />
              Detected Retakes ({retakes.length})
            </div>
            <span className="text-[10px] text-zinc-400">Click to toggle Cut</span>
          </div>
          <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
            {retakes.map((rk) => (
              <div
                key={rk.id}
                onClick={() => {
                  onToggleRetakeDelete(rk.id);
                  onSeek(rk.start);
                }}
                className={`p-2 rounded-lg border text-[11px] cursor-pointer transition ${
                  rk.deleted
                    ? 'bg-rose-500/15 border-rose-500/40 opacity-75'
                    : 'bg-studio-panel border-studio-border hover:border-purple-400/60'
                }`}
              >
                <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-0.5">
                  <span className="font-mono">
                    {formatTime(rk.start, true)} → {formatTime(rk.end, true)}
                  </span>
                  <span className={rk.deleted ? 'text-rose-300 font-semibold' : 'text-purple-300'}>
                    {rk.deleted ? 'Cut' : rk.reason}
                  </span>
                </div>
                <div className={`text-zinc-200 ${rk.deleted ? 'line-through text-rose-200' : ''}`}>
                  “{rk.take_text}”
                </div>
                <div className="text-[10px] text-emerald-400/90 mt-0.5 truncate">
                  Kept: “{rk.kept_text}”
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Natural Cut Flow Controls */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <Wand2 className="w-3.5 h-3.5 text-emerald-400" />
          Natural Cut Flow (Export Smoothing)
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {CUT_STYLES.map((opt) => (
            <button
              key={opt.id}
              onClick={() => {
                onChangeCutFlow({
                  cut_style: opt.id,
                  cut_crossfade_ms: opt.id === 'dissolve' ? 90 : opt.id === 'seamless' ? 50 : 0,
                });
              }}
              className={`p-2 rounded-lg border text-left transition ${
                cutStyle === opt.id
                  ? 'bg-emerald-500/15 border-emerald-400 text-emerald-200'
                  : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <div className="text-[11px] font-semibold leading-tight">{opt.label}</div>
              <div className="text-[9px] text-zinc-500 mt-0.5 leading-tight">{opt.desc}</div>
            </button>
          ))}
        </div>

        <div className="space-y-2 text-[11px] pt-1">
          {cutStyle !== 'hard' && (
            <div>
              <div className="flex justify-between text-zinc-400 mb-0.5">
                <span>{cutStyle === 'dissolve' ? 'Video + Audio Blend' : 'Audio Crossfade'}</span>
                <span className="font-mono text-zinc-200">{cutCrossfadeMs} ms</span>
              </div>
              <input
                type="range"
                min={20}
                max={180}
                step={10}
                value={cutCrossfadeMs}
                onChange={(e) => onChangeCutFlow({ cut_crossfade_ms: parseInt(e.target.value, 10) })}
                className="w-full h-1.5"
              />
            </div>
          )}

          <div>
            <div className="flex justify-between text-zinc-400 mb-0.5">
              <span>Absorb Micro-Slivers (No Glitch Blips)</span>
              <span className="font-mono text-zinc-200">{minKeepDuration.toFixed(2)}s</span>
            </div>
            <input
              type="range"
              min={0.05}
              max={0.5}
              step={0.05}
              value={minKeepDuration}
              onChange={(e) => onChangeCutFlow({ min_keep_duration: parseFloat(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>
        </div>
      </div>

      {/* Filler Words Manager */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5">
        <div className="text-xs font-semibold text-white">Filler Words to Auto-Delete</div>
        <div className="flex flex-wrap gap-1.5">
          {fillerWords.map((word) => (
            <span
              key={word}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px]"
            >
              {word}
              <button
                onClick={() => onChangeFillerWords(fillerWords.filter((w) => w !== word))}
                className="hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
        <div className="flex gap-1.5">
          <input
            type="text"
            value={newFiller}
            onChange={(e) => setNewFiller(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addFiller()}
            placeholder="Add word (e.g. voila, basically)..."
            className="flex-1 bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-500"
          />
          <button
            onClick={addFiller}
            className="px-2.5 py-1.5 rounded-lg bg-studio-elevated hover:bg-zinc-700 text-zinc-200 border border-studio-border"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Silence / Silero Neural VAD Detection Settings */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            Silence & Gap Detection
            {(vadUsed === 'silero-vad' || (sileroAvailable && vadMode === 'silero')) && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                Silero VAD
              </span>
            )}
          </div>
          <button
            onClick={onRescanCuts}
            disabled={isRescanning}
            className="flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${isRescanning ? 'animate-spin' : ''}`} />
            Re-scan
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 bg-studio-panel p-1 rounded-lg border border-studio-border text-[11px]">
          <button
            onClick={() => onChangeVadMode('silero')}
            disabled={!sileroAvailable}
            className={`py-1 rounded font-medium transition disabled:opacity-40 ${
              vadMode === 'silero' && sileroAvailable
                ? 'bg-emerald-400 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Silero Neural VAD
          </button>
          <button
            onClick={() => onChangeVadMode('db')}
            className={`py-1 rounded font-medium transition ${
              vadMode === 'db' || !sileroAvailable
                ? 'bg-cyan-400 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Classic dB Level
          </button>
        </div>

        <div className="space-y-2 text-[11px]">
          <div>
            <div className="flex justify-between text-zinc-400 mb-0.5">
              <span>{vadMode === 'silero' && sileroAvailable ? 'Speech Sensitivity' : 'Silence Threshold'}</span>
              <span className="font-mono text-zinc-200">{silenceThresholdDb} dB</span>
            </div>
            <input
              type="range"
              min={-55}
              max={-15}
              step={1}
              value={silenceThresholdDb}
              onChange={(e) => onChangeSilenceConfig({ thresholdDb: parseFloat(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-zinc-400 mb-0.5">
              <span>Minimum Gap Length</span>
              <span className="font-mono text-zinc-200">{minSilenceDuration.toFixed(2)}s</span>
            </div>
            <input
              type="range"
              min={0.25}
              max={2.0}
              step={0.05}
              value={minSilenceDuration}
              onChange={(e) => onChangeSilenceConfig({ minDuration: parseFloat(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>

          <div>
            <div className="flex justify-between text-zinc-400 mb-0.5">
              <span>Natural Breathing Padding</span>
              <span className="font-mono text-zinc-200">{paddingSeconds.toFixed(2)}s</span>
            </div>
            <input
              type="range"
              min={0}
              max={0.35}
              step={0.01}
              value={paddingSeconds}
              onChange={(e) => onChangeSilenceConfig({ padding: parseFloat(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>
        </div>
      </div>

      {/* Virtualized Interactive Transcript Editor */}
      {tokenRows.length > 0 && (
        <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-white">
              Interactive Transcript ({words.length} words)
            </div>
            <span className="text-[10px] text-zinc-500">Click word/gap to Cut</span>
          </div>

          <div
            ref={transcriptParentRef}
            className="h-72 overflow-y-auto pr-1 relative"
          >
            <div
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                width: '100%',
                position: 'relative',
              }}
            >
              {rowVirtualizer.getVirtualItems().map((vRow) => {
                const row = tokenRows[vRow.index];
                return (
                  <div
                    key={vRow.key}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${vRow.start}px)`,
                    }}
                    className="flex flex-nowrap items-center gap-1 text-xs py-0.5 overflow-hidden"
                  >
                    {row.map((item) => {
                      if (item.kind === 'silence') {
                        const s = item.silence;
                        return (
                          <button
                            key={s.id}
                            onClick={() => {
                              onToggleSilenceDelete(s.id);
                              onSeek(s.start);
                            }}
                            title={`Silence ${formatTime(s.start, true)} – ${formatTime(s.end, true)}`}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition shrink-0 ${
                              s.deleted
                                ? 'bg-rose-500/20 text-rose-300 border-rose-500/40 line-through opacity-75'
                                : 'bg-zinc-800/80 text-zinc-400 border-zinc-700 hover:border-amber-400/60'
                            }`}
                          >
                            ⋯ {s.duration.toFixed(1)}s
                          </button>
                        );
                      }

                      const w = item.word;
                      const isCurrent = currentTime >= w.start && currentTime <= w.end;
                      return (
                        <button
                          key={w.id}
                          onClick={() => {
                            onToggleWordDelete(w.id);
                            onSeek(w.start);
                          }}
                          title={`${formatTime(w.start, true)} (${
                            w.is_filler ? 'Filler' : w.is_retake ? 'Repeated retake' : 'Click to toggle cut'
                          })`}
                          className={`px-1 py-0.5 rounded transition shrink-0 ${
                            w.deleted
                              ? 'bg-rose-500/20 text-rose-300 line-through opacity-70'
                              : w.is_filler
                              ? 'bg-amber-500/25 text-amber-200 border border-amber-500/40'
                              : w.is_retake
                              ? 'bg-purple-500/25 text-purple-200 border border-purple-500/40'
                              : isCurrent
                              ? 'bg-cyan-400/25 text-cyan-200'
                              : 'text-zinc-200 hover:bg-studio-elevated'
                          }`}
                        >
                          {w.text}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
