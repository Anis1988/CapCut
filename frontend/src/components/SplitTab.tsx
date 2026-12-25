import React, { useState } from 'react';
import {
  Archive,
  Download,
  Flame,
  Loader2,
  Play,
  Scissors,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  ExportedSplitResult,
  HighlightClip,
  JobProgress,
  ResolutionOption,
  SplitPart,
} from '../types/editor';
import { formatBytes, formatTime } from '../utils/time';

interface SplitTabProps {
  hasProject: boolean;
  duration: number;
  splitParts: SplitPart[];
  highlights: HighlightClip[];
  isFindingHighlights: boolean;
  isGeneratingPlan: boolean;
  isExportingSplits: boolean;
  splitExportProgress: JobProgress | null;
  exportedResult: ExportedSplitResult | null;
  onFindHighlights: (cfg: { targetDuration: number; maxClips: number }) => void;
  onUseHighlightsAsSplits: (clips: HighlightClip[]) => void;
  onGeneratePlan: (cfg: {
    mode: 'duration' | 'parts';
    targetDuration: number;
    numParts: number;
    smartSnap: boolean;
  }) => void;
  onUpdatePart: (id: string, patch: Partial<SplitPart>) => void;
  onDeletePart: (id: string) => void;
  onExportSplits: (cfg: {
    applyEdits: boolean;
    burnSubtitles: boolean;
    resolution: ResolutionOption;
    parallelWorkers: number;
  }) => void;
  onCancelExportSplits: () => void;
  onSeek: (time: number) => void;
}

const DURATION_PRESETS = [30, 60, 90, 120, 180];
const PART_PRESETS = [2, 4, 6, 8];

export const SplitTab: React.FC<SplitTabProps> = ({
  hasProject,
  duration,
  splitParts,
  highlights,
  isFindingHighlights,
  isGeneratingPlan,
  isExportingSplits,
  splitExportProgress,
  exportedResult,
  onFindHighlights,
  onUseHighlightsAsSplits,
  onGeneratePlan,
  onUpdatePart,
  onDeletePart,
  onExportSplits,
  onCancelExportSplits,
  onSeek,
}) => {
  const [mode, setMode] = useState<'duration' | 'parts'>('duration');
  const [targetDuration, setTargetDuration] = useState(60);
  const [numParts, setNumParts] = useState(4);
  const [smartSnap, setSmartSnap] = useState(true);
  const [applyEdits, setApplyEdits] = useState(true);
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [resolution, setResolution] = useState<ResolutionOption>('1080p');
  const [parallelWorkers, setParallelWorkers] = useState(4);

  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a long video (e.g. 8 minutes) to find top AI highlights or split into multiple shorter clips with parallel batch export.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      {/* AI Highlight / Best-Clip Finder */}
      <div className="p-3 rounded-xl bg-studio-bg border border-amber-500/30 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            AI Highlight / Best-Clip Finder
          </div>
          <span className="text-[10px] text-zinc-400">Hook + Energy</span>
        </div>

        <button
          onClick={() => onFindHighlights({ targetDuration: Math.min(60, targetDuration), maxClips: 5 })}
          disabled={isFindingHighlights}
          className="w-full py-2 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition"
        >
          {isFindingHighlights ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Scoring Best Moments...
            </>
          ) : (
            <>
              <Flame className="w-4 h-4" /> Find Best Viral Clips
            </>
          )}
        </button>

        {highlights.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
              {highlights.map((hl) => (
                <div
                  key={hl.id}
                  className="p-2 rounded-lg bg-studio-panel border border-studio-border space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      onClick={() => onSeek(hl.start)}
                      className="flex items-center gap-1.5 text-left text-xs font-semibold text-zinc-100 hover:text-cyan-300 truncate"
                    >
                      <Play className="w-3 h-3 text-cyan-400 fill-current shrink-0" />
                      <span className="truncate">
                        #{hl.rank} {hl.title}
                      </span>
                    </button>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold shrink-0">
                      {hl.score}/100
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                    <span>
                      {formatTime(hl.start)} → {formatTime(hl.end)} ({Math.round(hl.duration)}s)
                    </span>
                    <button
                      onClick={() => onUseHighlightsAsSplits([hl])}
                      className="text-cyan-400 hover:text-cyan-300 font-sans"
                    >
                      + Queue
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {hl.reasons.map((r, i) => (
                      <span
                        key={i}
                        className="text-[9px] px-1.5 py-0.5 rounded bg-studio-bg text-zinc-300 border border-studio-border"
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <button
              onClick={() => onUseHighlightsAsSplits(highlights)}
              className="w-full py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/40 text-[11px] font-semibold transition"
            >
              Load All {highlights.length} Highlights into Batch Export
            </button>
          </div>
        )}
      </div>

      {/* Split Mode Config */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <Scissors className="w-3.5 h-3.5 text-cyan-400" />
          Smart Video Splitter
        </div>

        <div className="grid grid-cols-2 gap-1.5 bg-studio-panel p-1 rounded-lg border border-studio-border">
          <button
            onClick={() => setMode('duration')}
            className={`py-1.5 rounded-md text-xs font-medium transition ${
              mode === 'duration' ? 'bg-cyan-400 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            By Clip Length
          </button>
          <button
            onClick={() => setMode('parts')}
            className={`py-1.5 rounded-md text-xs font-medium transition ${
              mode === 'parts' ? 'bg-cyan-400 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            By # of Parts
          </button>
        </div>

        {mode === 'duration' ? (
          <div className="space-y-2">
            <div className="flex justify-between text-[11px] text-zinc-400">
              <span>Target clip duration</span>
              <span className="font-mono text-zinc-200">
                {targetDuration}s (~{Math.max(1, Math.ceil(duration / targetDuration))} clips)
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DURATION_PRESETS.map((sec) => (
                <button
                  key={sec}
                  onClick={() => setTargetDuration(sec)}
                  className={`px-2.5 py-1 rounded-md text-xs border transition ${
                    targetDuration === sec
                      ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                      : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
            <input
              type="number"
              min={5}
              max={3600}
              value={targetDuration}
              onChange={(e) => setTargetDuration(Math.max(5, parseInt(e.target.value, 10) || 60))}
              className="w-full bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 text-xs text-zinc-200"
            />
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex justify-between text-[11px] text-zinc-400">
              <span>Number of clips</span>
              <span className="font-mono text-zinc-200">
                ~{formatTime(duration / Math.max(1, numParts))} each
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PART_PRESETS.map((n) => (
                <button
                  key={n}
                  onClick={() => setNumParts(n)}
                  className={`px-3 py-1 rounded-md text-xs border transition ${
                    numParts === n
                      ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                      : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {n} parts
                </button>
              ))}
            </div>
            <input
              type="number"
              min={2}
              max={60}
              value={numParts}
              onChange={(e) => setNumParts(Math.max(2, parseInt(e.target.value, 10) || 4))}
              className="w-full bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 text-xs text-zinc-200"
            />
          </div>
        )}

        <label className="flex items-start gap-2 text-xs text-zinc-300 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={smartSnap}
            onChange={(e) => setSmartSnap(e.target.checked)}
            className="mt-0.5 accent-cyan-400"
          />
          <span>
            <strong className="text-zinc-100">Smart Sentence & Pause Snap</strong>
            <span className="block text-[10px] text-zinc-500">
              Adjusts cut points (±10s) so clips never chop mid-sentence
            </span>
          </span>
        </label>

        <button
          onClick={() => onGeneratePlan({ mode, targetDuration, numParts, smartSnap })}
          disabled={isGeneratingPlan}
          className="w-full py-2 rounded-lg bg-cyan-400 hover:bg-cyan-300 disabled:opacity-60 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition"
        >
          {isGeneratingPlan ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Calculating Smart Splits...
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" /> Generate Split Plan
            </>
          )}
        </button>
      </div>

      {/* Split Plan List & Parallel Batch Export */}
      {splitParts.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-200">
              Export Queue ({splitParts.length} clips)
            </span>
            <span className="text-[10px] text-amber-300">Yellow markers on timeline</span>
          </div>

          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {splitParts.map((part) => (
              <div
                key={part.id}
                className="p-2.5 rounded-xl bg-studio-bg border border-studio-border space-y-2"
              >
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onSeek(part.start)}
                    title="Jump playhead to clip start"
                    className="p-1.5 rounded-lg bg-studio-elevated hover:bg-zinc-700 text-cyan-400"
                  >
                    <Play className="w-3 h-3 fill-current" />
                  </button>
                  <input
                    type="text"
                    value={part.title}
                    onChange={(e) => onUpdatePart(part.id, { title: e.target.value })}
                    className="flex-1 bg-studio-panel border border-studio-border rounded px-2 py-1 text-xs text-zinc-100"
                  />
                  <button
                    onClick={() => onDeletePart(part.id)}
                    className="text-zinc-500 hover:text-rose-400 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
                  <span>
                    {formatTime(part.start, true)} → {formatTime(part.end, true)}
                  </span>
                  <span className="text-cyan-400">
                    Final: {formatTime(part.effective_duration)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Batch Export Options */}
          <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5 text-xs">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-zinc-300">Apply cuts, erase, reframe & filters</span>
              <input
                type="checkbox"
                checked={applyEdits}
                onChange={(e) => setApplyEdits(e.target.checked)}
                className="accent-cyan-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-zinc-300">Burn-in synced subtitles per clip</span>
              <input
                type="checkbox"
                checked={burnSubtitles}
                disabled={!applyEdits}
                onChange={(e) => setBurnSubtitles(e.target.checked)}
                className="accent-cyan-400"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-zinc-400 block mb-1">Resolution</label>
                <select
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value as ResolutionOption)}
                  className="w-full bg-studio-panel border border-studio-border rounded px-2 py-1 text-xs text-zinc-200"
                >
                  <option value="720p">720p HD</option>
                  <option value="1080p">1080p Full HD</option>
                  <option value="4k">4K UHD</option>
                  <option value="source">Original Source</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] text-zinc-400 block mb-1">Parallel Workers</label>
                <select
                  value={parallelWorkers}
                  onChange={(e) => setParallelWorkers(parseInt(e.target.value, 10))}
                  className="w-full bg-studio-panel border border-studio-border rounded px-2 py-1 text-xs text-zinc-200"
                >
                  <option value={1}>1× Sequential</option>
                  <option value={2}>2× Parallel</option>
                  <option value={3}>3× Parallel</option>
                  <option value={4}>4× Parallel (Fast)</option>
                  <option value={6}>6× Parallel (M-Pro Max)</option>
                </select>
              </div>
            </div>

            {isExportingSplits ? (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-emerald-300 font-medium flex items-center gap-1.5 truncate">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    {splitExportProgress?.stage || 'Exporting...'}
                  </span>
                  <span className="font-mono text-zinc-200">
                    {Math.round(splitExportProgress?.progress || 0)}%
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-studio-panel overflow-hidden border border-studio-border">
                  <div
                    style={{ width: `${Math.max(4, splitExportProgress?.progress || 4)}%` }}
                    className="h-full bg-emerald-400 transition-all duration-200"
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span className="truncate">{splitExportProgress?.message || 'Working...'}</span>
                  <button
                    onClick={onCancelExportSplits}
                    className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 flex items-center gap-1"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" /> Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() =>
                  onExportSplits({ applyEdits, burnSubtitles, resolution, parallelWorkers })
                }
                className="w-full py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <Archive className="w-4 h-4" /> Parallel Export {splitParts.length} Clips + ZIP
              </button>
            )}
          </div>
        </div>
      )}

      {/* Exported Downloads */}
      {exportedResult && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-emerald-300">
              Ready to Download ({exportedResult.parts.length} clips)
            </span>
            <a
              href={exportedResult.zip_download_url}
              download={exportedResult.zip_filename}
              className="px-2.5 py-1 rounded-md bg-emerald-400 text-zinc-950 text-[11px] font-semibold flex items-center gap-1 hover:bg-emerald-300"
            >
              <Archive className="w-3 h-3" /> Download ZIP
            </a>
          </div>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {exportedResult.parts.map((p) => (
              <a
                key={p.part_id}
                href={p.download_url}
                download={p.filename}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-studio-bg/80 hover:bg-studio-elevated border border-studio-border text-xs text-zinc-200"
              >
                <span className="truncate">{p.filename}</span>
                <span className="flex items-center gap-1.5 text-[11px] text-cyan-400 shrink-0">
                  {formatBytes(p.size_bytes)}
                  <Download className="w-3 h-3" />
                </span>
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
