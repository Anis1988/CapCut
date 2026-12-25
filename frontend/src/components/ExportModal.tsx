import React, { useState } from 'react';
import {
  CheckCircle2,
  Crown,
  Download,
  Film,
  FolderOpen,
  Loader2,
  Square,
  X,
  Zap,
} from 'lucide-react';
import { revealInFinder } from '../api/studioExtras';
import {
  AudioBitrateOption,
  EXPORT_PRESETS,
  ExportPresetConfig,
  ExportVideoResult,
  HealthInfo,
  JobProgress,
  ProjectMetadata,
  QualityTier,
  ResolutionOption,
  SubtitleStyle,
  VideoAdjustments,
  VideoCodecOption,
} from '../types/editor';
import { formatBytes, formatTime } from '../utils/time';

interface ExportModalProps {
  project: ProjectMetadata;
  health: HealthInfo | null;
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
  onApplyMaxQuality: () => void;
  onChangeAdjustments: (patch: Partial<VideoAdjustments>) => void;
  onExport: (cfg: {
    outputName: string;
    resolution: ResolutionOption;
    burnSubtitles: boolean;
  }) => void;
  onCancelExport: () => void;
}

const QUALITY_TIERS: Array<{ id: QualityTier; label: string; desc: string }> = [
  { id: 'balanced', label: 'Balanced', desc: 'Fast & compact' },
  { id: 'high', label: 'High', desc: 'Sharp social/web' },
  { id: 'master', label: 'Master', desc: 'Max studio detail' },
];

const CODECS: Array<{ id: VideoCodecOption; label: string; desc: string }> = [
  { id: 'h264', label: 'H.264 (.mp4)', desc: 'Universal compatibility' },
  { id: 'hevc_10bit', label: 'HEVC 10-bit (.mp4)', desc: 'Richer color, zero banding' },
  { id: 'prores', label: 'ProRes 422 HQ (.mov)', desc: 'Editing master + PCM audio' },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  project,
  health,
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
  onApplyMaxQuality,
  onChangeAdjustments,
  onExport,
  onCancelExport,
}) => {
  const defaultName = project.filename.replace(/\.[^/.]+$/, '') + '_edited';
  const [outputName, setOutputName] = useState(defaultName);
  const [resolution, setResolution] = useState<ResolutionOption>(
    adjustments.quality_tier === 'master'
      ? 'source'
      : adjustments.export_preset === 'youtube_4k'
      ? '4k'
      : '1080p',
  );
  const [burnSubtitles, setBurnSubtitles] = useState(subtitleStyle.enabled && subtitleCount > 0);
  const [revealingFinder, setRevealingFinder] = useState(false);
  const [finderNote, setFinderNote] = useState<string | null>(null);

  const hardwareEncoder = health?.hardware_encoder || null;
  const fileExtLabel = adjustments.video_codec === 'prores' ? 'MOV' : 'MP4';
  const savedPath = result
    ? (result as ExportVideoResult & { saved_path?: string | null }).saved_path || null
    : null;

  const handleRevealInFinder = async () => {
    if (!result || revealingFinder) return;
    setRevealingFinder(true);
    setFinderNote(null);
    try {
      const res = await revealInFinder({
        path: savedPath || undefined,
        project_id: project.project_id,
        filename: result.filename,
      });
      setFinderNote(`Opened in Finder: ${res.path}`);
    } catch (err) {
      setFinderNote(err instanceof Error ? err.message : 'Could not open Finder.');
    } finally {
      setRevealingFinder(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl max-h-[92vh] rounded-2xl bg-studio-panel border border-studio-border shadow-2xl overflow-hidden flex flex-col">
        <div className="px-5 py-3.5 border-b border-studio-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Film className="w-4 h-4 text-cyan-400" />
            Export Final Video ({fileExtLabel})
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                onApplyMaxQuality();
                setResolution('source');
              }}
              className="px-2.5 py-1 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 text-amber-300 border border-amber-400/40 text-[11px] font-semibold flex items-center gap-1 transition"
            >
              <Crown className="w-3 h-3" /> Set Max (M5 Pro)
            </button>
            <button
              onClick={onClose}
              className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-studio-elevated"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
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

            {/* Quality Tier */}
            <div>
              <label className="text-zinc-400 block mb-1">Encoding Quality Tier (Lanczos Scaling)</label>
              <div className="grid grid-cols-3 gap-1.5">
                {QUALITY_TIERS.map((tier) => (
                  <button
                    key={tier.id}
                    onClick={() => onChangeAdjustments({ quality_tier: tier.id })}
                    className={`p-2 rounded-lg border text-left transition ${
                      adjustments.quality_tier === tier.id
                        ? 'bg-amber-400/15 border-amber-400 text-amber-200'
                        : 'bg-studio-bg border-studio-border text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <div className="text-xs font-semibold">{tier.label}</div>
                    <div className="text-[10px] opacity-75">{tier.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Video Codec */}
            <div>
              <label className="text-zinc-400 block mb-1">Video Codec</label>
              <div className="grid grid-cols-3 gap-1.5">
                {CODECS.map((codec) => (
                  <button
                    key={codec.id}
                    onClick={() => onChangeAdjustments({ video_codec: codec.id })}
                    className={`p-2 rounded-lg border text-left transition ${
                      adjustments.video_codec === codec.id
                        ? 'bg-cyan-400/15 border-cyan-400 text-cyan-200'
                        : 'bg-studio-bg border-studio-border text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <div className="text-[11px] font-semibold">{codec.label}</div>
                    <div className="text-[9px] opacity-75 leading-tight mt-0.5">{codec.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Resolution & Audio Bitrate */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-zinc-400 block mb-1">Resolution</label>
                <div className="grid grid-cols-4 gap-1">
                  {(['720p', '1080p', '4k', 'source'] as ResolutionOption[]).map((res) => (
                    <button
                      key={res}
                      onClick={() => setResolution(res)}
                      className={`py-1.5 rounded-lg border text-[11px] font-medium transition ${
                        resolution === res
                          ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                          : 'bg-studio-bg border-studio-border text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {res === 'source' ? 'SRC' : res.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-zinc-400 block mb-1">Audio Quality (48 kHz)</label>
                <div className="grid grid-cols-3 gap-1">
                  {(['192k', '256k', '320k'] as AudioBitrateOption[]).map((br) => (
                    <button
                      key={br}
                      disabled={adjustments.video_codec === 'prores'}
                      onClick={() => onChangeAdjustments({ audio_bitrate: br })}
                      className={`py-1.5 rounded-lg border text-[11px] font-medium transition disabled:opacity-40 ${
                        adjustments.audio_bitrate === br
                          ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                          : 'bg-studio-bg border-studio-border text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {adjustments.video_codec === 'prores' ? 'PCM' : br}
                    </button>
                  ))}
                </div>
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
                    ? `Active (${health?.videotoolbox_qscale ? 'Constant Quality -q:v' : hardwareEncoder}) — uncheck for archival CPU x264/x265`
                    : 'Not available on this system (using CPU encoder)'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={adjustments.use_hardware_encoding}
                disabled={!hardwareEncoder}
                onChange={(e) => onChangeAdjustments({ use_hardware_encoding: e.target.checked })}
                className="accent-emerald-400 w-4 h-4"
              />
            </label>

            <label className="flex items-center justify-between p-2.5 rounded-xl bg-studio-bg border border-studio-border cursor-pointer">
              <div>
                <div className="text-zinc-200 font-medium">Burn-in Styled Subtitles</div>
                <div className="text-[10px] text-zinc-500">
                  {subtitleCount > 0
                    ? `${subtitleCount} captions synced automatically (${health?.subtitle_backend || 'auto'})`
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

            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-studio-bg/80 border border-studio-border text-[11px] text-zinc-400">
              <FolderOpen className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span>
                Finished videos automatically save to <strong className="text-zinc-200">Movies → CapCut Studio</strong>
              </span>
            </div>
          </div>

          {/* Live SSE Progress Bar + Cancel */}
          {isExporting && (
            <div className="p-3.5 rounded-xl bg-studio-bg border border-cyan-500/35 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-cyan-300 font-medium flex items-center gap-1.5 truncate">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  {exportProgress?.stage || 'Rendering...'}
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
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Export Complete ({formatBytes(result.size_bytes)})
                  </div>
                  <div className="text-[10px] text-emerald-200/80 pl-6">
                    {savedPath
                      ? `Saved to Movies / CapCut Studio / ${result.filename}`
                      : `Ready: ${result.filename}`}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={handleRevealInFinder}
                    disabled={revealingFinder}
                    className="px-3 py-1.5 rounded-lg bg-studio-panel hover:bg-studio-elevated text-emerald-200 border border-emerald-400/50 text-xs font-semibold flex items-center gap-1.5 transition"
                  >
                    {revealingFinder ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FolderOpen className="w-3.5 h-3.5 text-emerald-300" />
                    )}
                    Show in Finder
                  </button>
                  <a
                    href={result.download_url}
                    download={result.filename}
                    className="px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-zinc-950 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Download {fileExtLabel}
                  </a>
                </div>
              </div>
              {finderNote && (
                <div className="text-[10px] text-zinc-300 pl-6 truncate">{finderNote}</div>
              )}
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
              <Download className="w-4 h-4" /> Render {fileExtLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
