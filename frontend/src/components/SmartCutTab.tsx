import React, { useMemo, useState } from 'react';
import {
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { CutStyle, SilenceGap, WordToken } from '../types/editor';
import { formatTime } from '../utils/time';

interface SmartCutTabProps {
  hasProject: boolean;
  isTranscribing: boolean;
  isRescanning: boolean;
  detectedLanguage: string | null;
  words: WordToken[];
  silences: SilenceGap[];
  fillerWords: string[];
  silenceThresholdDb: number;
  minSilenceDuration: number;
  paddingSeconds: number;
  cutStyle: CutStyle;
  cutCrossfadeMs: number;
  minKeepDuration: number;
  currentTime: number;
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
  onTranscribe: (language: string | null, modelSize: 'tiny' | 'base' | 'small' | 'medium') => void;
  onRescanCuts: () => void;
  onToggleWordDelete: (wordId: string) => void;
  onToggleSilenceDelete: (silenceId: string) => void;
  onAutoCutFillers: () => void;
  onAutoCutSilences: () => void;
  onRestoreAll: () => void;
  onSeek: (time: number) => void;
}

const CUT_STYLES: Array<{ id: CutStyle; label: string; desc: string }> = [
  { id: 'seamless', label: 'Seamless Audio', desc: 'Zero-click J/L blend' },
  { id: 'dissolve', label: 'Smooth Blend', desc: 'Soft video + audio glide' },
  { id: 'hard', label: 'Crisp Jump', desc: 'Instant fast cut' },
];

export const SmartCutTab: React.FC<SmartCutTabProps> = ({
  hasProject,
  isTranscribing,
  isRescanning,
  detectedLanguage,
  words,
  silences,
  fillerWords,
  silenceThresholdDb,
  minSilenceDuration,
  paddingSeconds,
  cutStyle,
  cutCrossfadeMs,
  minKeepDuration,
  currentTime,
  onChangeFillerWords,
  onChangeSilenceConfig,
  onChangeCutFlow,
  onTranscribe,
  onRescanCuts,
  onToggleWordDelete,
  onToggleSilenceDelete,
  onAutoCutFillers,
  onAutoCutSilences,
  onRestoreAll,
  onSeek,
}) => {
  const [language, setLanguage] = useState<string>('auto');
  const [modelSize, setModelSize] = useState<'tiny' | 'base' | 'small' | 'medium'>('base');
  const [newFiller, setNewFiller] = useState('');

  const fillerCount = useMemo(() => words.filter((w) => w.is_filler).length, [words]);
  const deletedFillers = useMemo(() => words.filter((w) => w.is_filler && w.deleted).length, [words]);
  const deletedSilences = useMemo(() => silences.filter((s) => s.deleted).length, [silences]);

  const addFiller = () => {
    const cleaned = newFiller.trim().toLowerCase();
    if (!cleaned || fillerWords.includes(cleaned)) {
      setNewFiller('');
      return;
    }
    onChangeFillerWords([...fillerWords, cleaned]);
    setNewFiller('');
  };

  // Interleave transcript words and silence gaps chronologically
  const timelineTokens = useMemo(() => {
    type Item =
      | { kind: 'word'; start: number; word: WordToken }
      | { kind: 'silence'; start: number; silence: SilenceGap };

    const items: Item[] = [
      ...words.map((word) => ({ kind: 'word' as const, start: word.start, word })),
      ...silences.map((silence) => ({ kind: 'silence' as const, start: silence.start, silence })),
    ];
    items.sort((a, b) => a.start - b.start);
    return items;
  }, [words, silences]);

  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video to enable auto-transcription, filler word removal (“hmm”, “hein”, “uh”), and silence cutting.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      {/* Transcription Controls */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            Whisper AI Transcription
          </div>
          {detectedLanguage && (
            <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              Lang: {detectedLanguage}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[11px] text-zinc-400 block mb-1">Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-200"
            >
              <option value="auto">Auto-Detect</option>
              <option value="en">English</option>
              <option value="fr">French</option>
              <option value="ar">Arabic</option>
              <option value="es">Spanish</option>
              <option value="de">German</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-zinc-400 block mb-1">Model Speed</label>
            <select
              value={modelSize}
              onChange={(e) => setModelSize(e.target.value as 'tiny' | 'base' | 'small' | 'medium')}
              className="w-full bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-200"
            >
              <option value="tiny">Tiny (Fastest)</option>
              <option value="base">Base (Balanced)</option>
              <option value="small">Small (Accurate)</option>
              <option value="medium">Medium (Best)</option>
            </select>
          </div>
        </div>

        <button
          onClick={() => onTranscribe(language === 'auto' ? null : language, modelSize)}
          disabled={isTranscribing}
          className="w-full py-2 rounded-lg bg-cyan-400 hover:bg-cyan-300 disabled:opacity-60 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-2 transition"
        >
          {isTranscribing ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Transcribing & Scanning...
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              {words.length > 0 ? 'Re-Transcribe Video' : 'Transcribe & Detect Fillers / Gaps'}
            </>
          )}
        </button>
      </div>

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

      {/* Silence / Gap Detection Settings */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-white">Silence & Gap Detection</div>
          <button
            onClick={onRescanCuts}
            disabled={isRescanning}
            className="flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300 disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${isRescanning ? 'animate-spin' : ''}`} />
            Re-scan
          </button>
        </div>

        <div className="space-y-2 text-[11px]">
          <div>
            <div className="flex justify-between text-zinc-400 mb-0.5">
              <span>Silence Threshold</span>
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

      {/* Bulk One-Click Cut Actions */}
      {(words.length > 0 || silences.length > 0) && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={onAutoCutFillers}
              className="py-2 px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/35 text-xs font-medium flex items-center justify-center gap-1.5 transition"
            >
              <Scissors className="w-3.5 h-3.5" />
              Cut Fillers ({fillerCount})
            </button>
            <button
              onClick={onAutoCutSilences}
              className="py-2 px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/35 text-xs font-medium flex items-center justify-center gap-1.5 transition"
            >
              <Scissors className="w-3.5 h-3.5" />
              Cut Silences ({silences.length})
            </button>
          </div>

          {(deletedFillers > 0 || deletedSilences > 0) && (
            <button
              onClick={onRestoreAll}
              className="w-full py-1.5 rounded-lg bg-studio-elevated hover:bg-zinc-800 text-zinc-300 border border-studio-border text-xs flex items-center justify-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restore All ({deletedFillers} fillers, {deletedSilences} silences cut)
            </button>
          )}
        </div>
      )}

      {/* Interactive Transcript Editor */}
      {timelineTokens.length > 0 && (
        <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-white">Interactive Transcript</div>
            <span className="text-[10px] text-zinc-500">Click any word or gap to Cut / Keep</span>
          </div>

          <div className="flex flex-wrap gap-1 leading-relaxed text-xs max-h-72 overflow-y-auto pr-1">
            {timelineTokens.map((item) => {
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
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition ${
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
                  title={`${formatTime(w.start, true)} (${w.is_filler ? 'Filler word' : 'Click to toggle cut'})`}
                  className={`px-1 py-0.5 rounded transition ${
                    w.deleted
                      ? 'bg-rose-500/20 text-rose-300 line-through opacity-70'
                      : w.is_filler
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-500/40'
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
        </div>
      )}
    </div>
  );
};
