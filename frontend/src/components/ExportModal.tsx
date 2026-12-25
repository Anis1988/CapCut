import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Square,
  X,
  Zap,
} from 'lucide-react';
import {
  EXPORT_PRESETS,
  ExportPresetConfig,
  ExportVideoResult,
  JobProgress,
  ProjectMetadata,
  ResolutionOption,
  SubtitleStyle,
  VideoAdjustments,
} from '../types/editor';
import { formatBytes, formatTime } from '../utils/time';

interface ExportModalProps {
  project: ProjectMetadata;
  hardwareEncoder: string | null;
  effectiveDuration: number;
  cutCount: number;
  subtitleCount: number;
  removalCount: number;
  subtitleStyle: SubtitleStyle;
  adjustments: VideoAdjustments;
  isExporting: boolean;
  exportProgress: JobProgress | null;
  result: ExportVideoResult | null;
  onClose: () => void;
  onApplyPreset: (preset: ExportPresetConfig) => void;
  onToggleHardware: (enabled: boolean) => void;
  onExport: (cfg: {
    outputName: string;
    resolution: ResolutionOption;
    burnSubtitles: boolean;
  }) => void;
  onCancelExport: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  project,
  hardwareEncoder,
  effectiveDuration,
  cutCount,
  subtitleCount,
  removalCount,
  subtitleStyle,
  adjustments,
  isExporting,
  exportProgress,
  result,
  onClose,
  onApplyPreset,
  onToggleHardware,
  onExport,
  onCancelExport,
}) => {
  const defaultName = project.filename.replace(/\.[^/.]+$/, '') + '_edited';
  const [outputName, setOutputName] = useState(defaultName);
  const [resolution, setResolution] = useState<ResolutionOption>(
    adjustments.export_preset === 'youtube_4k' ? '4k' : '1080p',
  );
  const [burnSubtitles, setBurnSubtitles] = useState(subtitleStyle.enabled && subtitleCount > 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-studio-panel border border-studio-border shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-studio-border flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Film className="w-4 h-4 text-cyan-400" />
            Export Final Video (MP4)
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-studio-elevated"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Edit Summary */}
          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="p-2 rounded-xl bg-studio-bg border border-studio-border">
              <div className="text-[10px] text-zinc-400">Length</div>
              <div className="text-xs font-semibold text-cyan-400 mt-0.5">
                {formatTime(effectiveDuration)}
              </div>
            </div>
            <div className="p-2 rounded-xl bg-studio-bg border border-studio-border">
              <div className="text-[10px] text-zinc-400">Cuts</div>
              <div className="text-xs font-semibold text-white mt-0.5">{cutCount}</div>
            </div>
            <div className="p-2 rounded-xl bg-studio-bg border border-studio-border">
              <div className="text-[10px] text-zinc-400">Ratio</div>
              <div className="text-xs font-semibold text-white mt-0.5">
                {adjustments.aspect_ratio}
              </div>
            </div>
            <div className="p-2 rounded-xl bg-studio-bg border border-studio-border">
              <div className="text-[10px] text-zinc-400">Erased Obj</div>
              <div className="text-xs font-semibold text-rose-300 mt-0.5">{removalCount}</div>
            </div>
          </div>

          {/* Quick Platform Presets */}
          <div className="space-y-1.5">
            <div className="text-[11px] text-zinc-400">Quick Platform Preset</div>
            <div className="flex flex-wrap gap-1.5">
              {EXPORT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  onClick={() => {
                    onApplyPreset(preset);
                    setResolution(preset.resolution);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] border transition ${
                    adjustments.export_preset === preset.id
                      ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                      : 'bg-studio-bg border-studio-border text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="text-zinc-400 block mb-1">Output Filename</label>
              <input
                type="text"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                className="w-full bg-studio-bg border border-studio-border rounded-lg px-3 py-2 text-zinc-100"
              />
            </div>

            <div>
              <label className="text-zinc-400 block mb-1">Export Resolution</label>
              <div className="grid grid-cols-4 gap-1.5">
                {(['720p', '1080p', '4k', 'source'] as ResolutionOption[]).map((res) => (
                  <button
                    key={res}
                    onClick={() => setResolution(res)}
                    className={`py-2 rounded-lg border font-medium transition ${
                      resolution === res
                        ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                        : 'bg-studio-bg border-studio-border text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {res.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center justify-between p-2.5 rounded-xl bg-studio-bg border border-studio-border cursor-pointer">
              <div>
                <div className="text-zinc-200 font-medium flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-emerald-400" />
                  Apple Silicon / GPU Hardware Encoding
                </div>
                <div className="text-[10px] text-zinc-500">
                  {hardwareEncoder
                    ? `Using ${hardwareEncoder} for 5–10× faster renders`
                    : 'Not available on this system (using CPU libx264)'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={adjustments.use_hardware_encoding}
                disabled={!hardwareEncoder}
                onChange={(e) => onToggleHardware(e.target.checked)}
                className="accent-emerald-400 w-4 h-4"
              />
            </label>

            <label className="flex items-center justify-between p-2.5 rounded-xl bg-studio-bg border border-studio-border cursor-pointer">
              <div>
                <div className="text-zinc-200 font-medium">Burn-in Styled Subtitles</div>
                <div className="text-[10px] text-zinc-500">
                  {subtitleCount > 0
                    ? `${subtitleCount} captions synced automatically to your cuts`
                    : 'No subtitles generated yet'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={burnSubtitles}
                disabled={subtitleCount === 0}
                onChange={(e) => setBurnSubtitles(e.target.checked)}
                className="accent-cyan-400 w-4 h-4"
              />
            </label>
          </div>

          {/* Live SSE Progress Bar + Cancel */}
          {isExporting && (
            <div className="p-3.5 rounded-xl bg-studio-bg border border-cyan-500/35 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-cyan-300 font-medium flex items-center gap-1.5 truncate">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  {exportProgress?.stage || 'Rendering MP4...'}
                </span>
                <span className="font-mono text-white font-semibold">
                  {Math.round(exportProgress?.progress || 0)}%
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-studio-panel overflow-hidden border border-studio-border">
                <div
                  style={{ width: `${Math.max(4, exportProgress?.progress || 4)}%` }}
                  className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-200"
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span className="truncate">{exportProgress?.message || 'Processing frames...'}</span>
                <button
                  onClick={onCancelExport}
                  className="px-2.5 py-1 rounded-md bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 flex items-center gap-1 text-[11px] font-medium"
                >
                  <Square className="w-2.5 h-2.5 fill-current" /> Cancel Render
                </button>
              </div>
            </div>
          )}

          {result && !isExporting && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                  <CheckCircle2 className="w-4 h-4" />
                  Export Complete ({formatBytes(result.size_bytes)})
                </div>
                <a
                  href={result.download_url}
                  download={result.filename}
                  className="px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-zinc-950 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Download MP4
                </a>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-zinc-300 border border-studio-border"
            >
              Close
            </button>
            <button
              onClick={() => onExport({ outputName, resolution, burnSubtitles })}
              disabled={isExporting}
              className="px-5 py-2 rounded-lg text-xs font-semibold bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 text-zinc-950 flex items-center gap-2"
            >
              <Download className="w-4 h-4" /> Render MP4
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
