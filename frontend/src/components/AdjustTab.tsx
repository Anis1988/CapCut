import React from 'react';
import {
  Crosshair,
  Focus,
  Gauge,
  Loader2,
  Maximize2,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  Zap,
  ZoomIn,
} from 'lucide-react';
import {
  PipOverlayItem,
  ProductTagOverlay,
  SpeedRampSegment,
  WhiteBalanceSettings,
  ZoomCue,
} from '../api/studioExtras';
import {
  AspectRatio,
  ColorPreset,
  DEFAULT_ADJUSTMENTS,
  EXPORT_PRESETS,
  ExportPresetConfig,
  HdrMode,
  ReframeKeyframe,
  ReframeMode,
  TimeRange,
  VideoAdjustments,
} from '../types/editor';
import { formatTime } from '../utils/time';
import { CreatorOverlaysPanel } from './CreatorOverlaysPanel';

interface AdjustTabProps {
  hasProject: boolean;
  isHdr: boolean;
  duration: number;
  currentTime: number;
  selectedRange: TimeRange | null;
  hardwareEncoder: string | null;
  adjustments: VideoAdjustments;
  reframeKeyframes: ReframeKeyframe[];
  reframeMeta: { detector: string; faceHits: number } | null;
  isTrackingReframe: boolean;
  speedRamps: SpeedRampSegment[];
  zoomCues: ZoomCue[];
  zoomPickMode: boolean;
  repickingZoomId: string | null;
  whiteBalance: WhiteBalanceSettings;
  wbPickMode: boolean;
  productTags: ProductTagOverlay[];
  pipOverlays: PipOverlayItem[];
  uploadingPip: boolean;
  onChange: (patch: Partial<VideoAdjustments>) => void;
  onApplyPreset: (preset: ExportPresetConfig) => void;
  onRunSmartReframe: () => void;
  onAddSpeedRamp: (speed: number, label: string, muteAudio: boolean) => void;
  onUpdateSpeedRamp: (id: string, patch: Partial<SpeedRampSegment>) => void;
  onDeleteSpeedRamp: (id: string) => void;
  onToggleZoomPickMode: (enabled: boolean, repickId?: string | null) => void;
  onUpdateZoomCue: (id: string, patch: Partial<ZoomCue>) => void;
  onDeleteZoomCue: (id: string) => void;
  onChangeWhiteBalance: (wb: WhiteBalanceSettings) => void;
  onToggleWbPickMode: (enabled: boolean) => void;
  onAddProductTag: (tag: Omit<ProductTagOverlay, 'id'>) => void;
  onUpdateProductTag: (id: string, patch: Partial<ProductTagOverlay>) => void;
  onDeleteProductTag: (id: string) => void;
  onUploadPipImage: (file: File) => Promise<void>;
  onUpdatePipOverlay: (id: string, patch: Partial<PipOverlayItem>) => void;
  onDeletePipOverlay: (id: string) => void;
  onSeek: (time: number) => void;
}

const RATIOS: AspectRatio[] = ['original', '16:9', '9:16', '1:1', '4:5'];
const REFRAME_MODES: Array<{ id: ReframeMode; label: string }> = [
  { id: 'crop', label: 'Center Crop' },
  { id: 'smart', label: 'Smart Track' },
  { id: 'blur', label: 'Blur BG' },
  { id: 'fit', label: 'Letterbox' },
];
const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const RAMP_QUICK_PRESETS: Array<{ speed: number; label: string; mute: boolean }> = [
  { speed: 0.5, label: '0.5x Slow', mute: false },
  { speed: 2, label: '2x Fast', mute: true },
  { speed: 3, label: '3x Blend', mute: true },
  { speed: 4, label: '4x Timelapse', mute: true },
];
const COLOR_PRESETS: Array<{ id: ColorPreset; label: string }> = [
  { id: 'none', label: 'Original' },
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'vibrant', label: 'Vibrant' },
  { id: 'bw', label: 'B&W' },
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cool' },
];
const HDR_MODES: Array<{ id: HdrMode; label: string; desc: string }> = [
  { id: 'auto_tonemap', label: 'Tone-Map SDR', desc: 'Fixes HDR washout' },
  { id: 'preserve_hdr', label: 'Keep 10-bit HDR', desc: 'True Rec.2020' },
  { id: 'off', label: 'Raw Pass', desc: 'No transform' },
];

export const AdjustTab: React.FC<AdjustTabProps> = ({
  hasProject,
  isHdr,
  duration,
  currentTime,
  selectedRange,
  hardwareEncoder,
  adjustments,
  reframeKeyframes,
  reframeMeta,
  isTrackingReframe,
  speedRamps,
  zoomCues,
  zoomPickMode,
  repickingZoomId,
  whiteBalance,
  wbPickMode,
  productTags,
  pipOverlays,
  uploadingPip,
  onChange,
  onApplyPreset,
  onRunSmartReframe,
  onAddSpeedRamp,
  onUpdateSpeedRamp,
  onDeleteSpeedRamp,
  onToggleZoomPickMode,
  onUpdateZoomCue,
  onDeleteZoomCue,
  onChangeWhiteBalance,
  onToggleWbPickMode,
  onAddProductTag,
  onUpdateProductTag,
  onDeleteProductTag,
  onUploadPipImage,
  onUpdatePipOverlay,
  onDeletePipOverlay,
  onSeek,
}) => {
  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video to apply White Balance, Product Tags, PiP Study Screenshots, Speed Ramps, Click-to-Zoom close-ups, Smart Reframe, and color grading.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-cyan-400" />
          Overlays, Motion, Zoom &amp; Color
        </div>
        <button
          onClick={() => onChange(DEFAULT_ADJUSTMENTS)}
          className="flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
        >
          <RotateCcw className="w-3 h-3" /> Reset
        </button>
      </div>

      {/* White Balance, Product Tags & PiP Study Screenshots */}
      <CreatorOverlaysPanel
        duration={duration}
        currentTime={currentTime}
        selectedRange={selectedRange}
        whiteBalance={whiteBalance}
        wbPickMode={wbPickMode}
        productTags={productTags}
        pipOverlays={pipOverlays}
        uploadingPip={uploadingPip}
        onChangeWhiteBalance={onChangeWhiteBalance}
        onToggleWbPickMode={onToggleWbPickMode}
        onAddProductTag={onAddProductTag}
        onUpdateProductTag={onUpdateProductTag}
        onDeleteProductTag={onDeleteProductTag}
        onUploadPipImage={onUploadPipImage}
        onUpdatePipOverlay={onUpdatePipOverlay}
        onDeletePipOverlay={onDeletePipOverlay}
        onSeek={onSeek}
      />

      {/* Per-Segment Speed Ramps (Timelapse for Makeup Blending / Study Notes) */}
      <div className="p-3 rounded-xl bg-studio-bg border border-amber-500/30 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
            <Gauge className="w-3.5 h-3.5 text-amber-400" />
            Speed Ramps / Timelapse ({speedRamps.length})
          </div>
          <span className="text-[10px] text-zinc-400">
            {selectedRange
              ? `Uses ${formatTime(selectedRange.start)}–${formatTime(selectedRange.end)}`
              : 'Uses 5s from playhead'}
          </span>
        </div>

        <p className="text-[10px] text-zinc-400 leading-relaxed">
          Fast-forward only blending or note-writing sections while keeping talking parts at 1x. Subtitles stay synced automatically.
        </p>

        <div className="grid grid-cols-4 gap-1">
          {RAMP_QUICK_PRESETS.map((p) => (
            <button
              key={p.label}
              onClick={() => onAddSpeedRamp(p.speed, p.label, p.mute)}
              className="py-1.5 px-1 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-200 text-[10px] font-semibold transition"
            >
              + {p.label}
            </button>
          ))}
        </div>

        {speedRamps.length > 0 && (
          <div className="space-y-2 pt-1 max-h-52 overflow-y-auto pr-1">
            {speedRamps.map((ramp) => (
              <div
                key={ramp.id}
                className="p-2 rounded-lg bg-studio-panel border border-studio-border space-y-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <label className="flex items-center gap-1.5 font-semibold text-zinc-100 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={ramp.enabled}
                      onChange={(e) => onUpdateSpeedRamp(ramp.id, { enabled: e.target.checked })}
                      className="accent-amber-400"
                    />
                    <span className="truncate">{ramp.label}</span>
                  </label>
                  <div className="flex items-center gap-1 shrink-0">
                    <select
                      value={ramp.speed}
                      onChange={(e) =>
                        onUpdateSpeedRamp(ramp.id, {
                          speed: parseFloat(e.target.value),
                          label: `${parseFloat(e.target.value)}x Speed`,
                        })
                      }
                      className="bg-studio-bg border border-studio-border rounded px-1 py-0.5 text-[10px] text-amber-300 font-mono"
                    >
                      {[0.5, 0.75, 1.5, 2, 3, 4, 6].map((sp) => (
                        <option key={sp} value={sp}>
                          {sp}x
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => onUpdateSpeedRamp(ramp.id, { mute_audio: !ramp.mute_audio })}
                      title={
                        ramp.mute_audio
                          ? 'Voice muted during timelapse (music stays on)'
                          : 'Keep sped-up voice audio'
                      }
                      className={`p-1 rounded border text-[10px] ${
                        ramp.mute_audio
                          ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                          : 'bg-studio-bg border-studio-border text-zinc-400'
                      }`}
                    >
                      {ramp.mute_audio ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                    </button>
                    <button
                      onClick={() => onSeek(ramp.start)}
                      title="Jump to ramp start"
                      className="p-1 rounded text-cyan-400 hover:bg-studio-bg"
                    >
                      <Play className="w-3 h-3 fill-current" />
                    </button>
                    <button
                      onClick={() => onDeleteSpeedRamp(ramp.id)}
                      className="p-1 rounded text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span className="font-mono">
                    {formatTime(ramp.start, true)} → {formatTime(ramp.end, true)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        onUpdateSpeedRamp(ramp.id, {
                          start: Number(Math.min(currentTime, Math.max(0, ramp.end - 0.1)).toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-amber-400"
                    >
                      In
                    </button>
                    <button
                      onClick={() =>
                        onUpdateSpeedRamp(ramp.id, {
                          end: Number(Math.max(currentTime, Math.min(duration, ramp.start + 0.1)).toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-amber-400"
                    >
                      Out
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Click-to-Zoom Close-Ups */}
      <div className="p-3 rounded-xl bg-studio-bg border border-cyan-500/30 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-cyan-200 flex items-center gap-1.5">
            <ZoomIn className="w-3.5 h-3.5 text-cyan-400" />
            Click-to-Zoom Close-Ups ({zoomCues.length})
          </div>
          <span className="text-[10px] text-zinc-400">Smooth glide in/out</span>
        </div>

        <button
          onClick={() => onToggleZoomPickMode(!zoomPickMode, null)}
          className={`w-full py-2 rounded-lg font-semibold text-xs flex items-center justify-center gap-1.5 transition ${
            zoomPickMode
              ? 'bg-cyan-400 text-zinc-950 shadow'
              : 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
          }`}
        >
          <Crosshair className="w-3.5 h-3.5" />
          {zoomPickMode
            ? repickingZoomId
              ? 'Click New Spot on Video...'
              : 'Click Eyes / Lips on Video to Zoom In'
            : 'Pick Focus Point on Video'}
        </button>

        {zoomCues.length > 0 && (
          <div className="space-y-2 pt-1 max-h-60 overflow-y-auto pr-1">
            {zoomCues.map((cue) => (
              <div
                key={cue.id}
                className="p-2 rounded-lg bg-studio-panel border border-studio-border space-y-2 text-[11px]"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <label className="flex items-center gap-1.5 font-semibold text-zinc-100 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={cue.enabled}
                      onChange={(e) => onUpdateZoomCue(cue.id, { enabled: e.target.checked })}
                      className="accent-cyan-400"
                    />
                    <span className="truncate">{cue.label}</span>
                  </label>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => onToggleZoomPickMode(true, cue.id)}
                      title="Click a new focus spot on the video"
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-cyan-400 text-[10px] text-cyan-300"
                    >
                      Repick
                    </button>
                    <button
                      onClick={() => onSeek(cue.start)}
                      title="Jump to close-up start"
                      className="p-1 rounded text-cyan-400 hover:bg-studio-bg"
                    >
                      <Play className="w-3 h-3 fill-current" />
                    </button>
                    <button
                      onClick={() => onDeleteZoomCue(cue.id)}
                      className="p-1 rounded text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-0.5">
                    <span>Zoom Depth</span>
                    <div className="flex items-center gap-1">
                      {[1.5, 1.8, 2.2].map((sc) => (
                        <button
                          key={sc}
                          onClick={() => onUpdateZoomCue(cue.id, { scale: sc })}
                          className={`px-1 rounded font-mono ${
                            Math.abs(cue.scale - sc) < 0.05
                              ? 'bg-cyan-400/20 text-cyan-200'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {sc}x
                        </button>
                      ))}
                      <span className="font-mono text-cyan-300 ml-1">{cue.scale.toFixed(2)}x</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={1.2}
                    max={2.5}
                    step={0.05}
                    value={cue.scale}
                    onChange={(e) => onUpdateZoomCue(cue.id, { scale: parseFloat(e.target.value) })}
                    className="w-full h-1.5"
                  />
                </div>

                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span className="font-mono">
                    {formatTime(cue.start, true)} → {formatTime(cue.end, true)} · ({Math.round(cue.x * 100)}%,{' '}
                    {Math.round(cue.y * 100)}%)
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        onUpdateZoomCue(cue.id, {
                          start: Number(Math.min(currentTime, Math.max(0, cue.end - 0.15)).toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-cyan-400"
                    >
                      In
                    </button>
                    <button
                      onClick={() =>
                        onUpdateZoomCue(cue.id, {
                          end: Number(Math.max(currentTime, Math.min(duration, cue.start + 0.15)).toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-cyan-400"
                    >
                      Out
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* One-Click Platform Export Presets */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2">
        <div className="text-[11px] font-semibold text-zinc-200 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
          Platform Export Presets
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {EXPORT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              onClick={() => onApplyPreset(preset)}
              className={`p-2 rounded-lg border text-left transition ${
                adjustments.export_preset === preset.id
                  ? 'bg-cyan-400/15 border-cyan-400 text-white'
                  : 'bg-studio-panel border-studio-border text-zinc-300 hover:border-zinc-600'
              }`}
            >
              <div className="text-xs font-semibold">{preset.label}</div>
              <div className="text-[10px] text-zinc-400">{preset.badge} · -14 LUFS</div>
            </button>
          ))}
        </div>
      </div>

      {/* Pro Video Mastering */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Sun className="w-3.5 h-3.5 text-amber-400" />
            Pro Video Mastering
          </div>
          {isHdr && (
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold">
              HDR Source
            </span>
          )}
        </div>

        <div className="space-y-1">
          <div className="text-[10px] text-zinc-400">HDR / iPhone Color Handling</div>
          <div className="grid grid-cols-3 gap-1">
            {HDR_MODES.map((m) => (
              <button
                key={m.id}
                onClick={() => onChange({ hdr_mode: m.id })}
                className={`p-1.5 rounded-lg border text-left transition ${
                  adjustments.hdr_mode === m.id
                    ? 'bg-amber-400/15 border-amber-400 text-amber-200'
                    : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <div className="text-[10px] font-semibold leading-tight">{m.label}</div>
                <div className="text-[9px] opacity-70 leading-tight mt-0.5">{m.desc}</div>
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-start justify-between gap-2 cursor-pointer pt-1">
          <div>
            <div className="text-xs text-zinc-200 font-medium">Detail Restore &amp; Chroma Denoise</div>
            <div className="text-[10px] text-zinc-500">
              Cleans sensor grain (hqdn3d) + subtle micro-sharpening
            </div>
          </div>
          <input
            type="checkbox"
            checked={adjustments.detail_enhance}
            onChange={(e) => onChange({ detail_enhance: e.target.checked })}
            className="mt-1 accent-cyan-400"
          />
        </label>

        <div className="pt-1 border-t border-studio-border space-y-2">
          <label className="flex items-start justify-between gap-2 cursor-pointer">
            <div>
              <div className="text-xs text-zinc-200 font-medium flex items-center gap-1.5">
                <Maximize2 className="w-3 h-3 text-cyan-400" />
                Auto Jump-Cut Punch-In Zoom
              </div>
              <div className="text-[10px] text-zinc-500">
                Alternates 100% ↔ {Math.round(adjustments.punch_in_scale * 100)}% zoom across cuts so edits feel intentional
              </div>
            </div>
            <input
              type="checkbox"
              checked={adjustments.auto_punch_in}
              onChange={(e) => onChange({ auto_punch_in: e.target.checked })}
              className="mt-1 accent-cyan-400"
            />
          </label>
          {adjustments.auto_punch_in && (
            <div className="text-[11px]">
              <div className="flex justify-between text-zinc-400 mb-0.5">
                <span>Punch-In Zoom Scale</span>
                <span className="font-mono text-cyan-300">
                  {Math.round(adjustments.punch_in_scale * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={1.03}
                max={1.15}
                step={0.01}
                value={adjustments.punch_in_scale}
                onChange={(e) => onChange({ punch_in_scale: parseFloat(e.target.value) })}
                className="w-full h-1.5"
              />
            </div>
          )}
        </div>
      </div>

      {/* Aspect Ratio & Smart Auto-Reframe */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5">
        <div className="text-[11px] font-medium text-zinc-300">Aspect Ratio (Canvas)</div>
        <div className="grid grid-cols-5 gap-1">
          {RATIOS.map((r) => (
            <button
              key={r}
              onClick={() => onChange({ aspect_ratio: r, export_preset: 'custom' })}
              className={`py-1.5 rounded-md text-[11px] font-medium border transition ${
                adjustments.aspect_ratio === r
                  ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                  : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {r === 'original' ? 'Orig' : r}
            </button>
          ))}
        </div>

        <div className="text-[11px] font-medium text-zinc-300 pt-1">Reframe Fill Mode</div>
        <div className="grid grid-cols-2 gap-1.5">
          {REFRAME_MODES.map((m) => (
            <button
              key={m.id}
              onClick={() => onChange({ reframe_mode: m.id })}
              className={`py-1.5 rounded-md text-xs border transition ${
                adjustments.reframe_mode === m.id
                  ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                  : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="pt-1 space-y-1.5">
          <button
            onClick={onRunSmartReframe}
            disabled={isTrackingReframe}
            className="w-full py-2 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 disabled:opacity-60 text-indigo-200 border border-indigo-400/40 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
          >
            {isTrackingReframe ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Tracking Face &amp; Subject Motion...
              </>
            ) : (
              <>
                <Focus className="w-3.5 h-3.5" /> Run Smart Auto-Reframe Tracking
              </>
            )}
          </button>
          {reframeKeyframes.length > 0 && (
            <div className="text-[10px] text-emerald-300 flex items-center justify-between px-1">
              <span>
                Tracked {reframeKeyframes.length} smooth keyframes
                {reframeMeta?.faceHits ? ` (${reframeMeta.faceHits} face locks)` : ' (motion saliency)'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Hardware GPU Encoding Toggle */}
      <label className="flex items-center justify-between p-3 rounded-xl bg-studio-bg border border-studio-border cursor-pointer">
        <div>
          <div className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-emerald-400" />
            GPU Hardware Encoding
          </div>
          <div className="text-[10px] text-zinc-400 mt-0.5">
            {hardwareEncoder
              ? `Detected: ${hardwareEncoder} (5–10× faster exports)`
              : 'No GPU encoder detected — will use CPU encoder'}
          </div>
        </div>
        <input
          type="checkbox"
          checked={adjustments.use_hardware_encoding}
          disabled={!hardwareEncoder}
          onChange={(e) => onChange({ use_hardware_encoding: e.target.checked })}
          className="accent-emerald-400 w-4 h-4"
        />
      </label>

      {/* Global Speed Control */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2">
        <div className="flex justify-between text-xs">
          <span className="font-medium text-zinc-300">Whole-Video Speed</span>
          <span className="font-mono text-cyan-400">{adjustments.speed.toFixed(2)}x</span>
        </div>
        <div className="grid grid-cols-6 gap-1">
          {SPEED_PRESETS.map((sp) => (
            <button
              key={sp}
              onClick={() => onChange({ speed: sp })}
              className={`py-1 rounded text-[11px] border ${
                Math.abs(adjustments.speed - sp) < 0.01
                  ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                  : 'bg-studio-panel border-studio-border text-zinc-400'
              }`}
            >
              {sp}x
            </button>
          ))}
        </div>
        <input
          type="range"
          min={0.25}
          max={4.0}
          step={0.05}
          value={adjustments.speed}
          onChange={(e) => onChange({ speed: parseFloat(e.target.value) })}
          className="w-full h-1.5"
        />
      </div>

      {/* Color Filters & Sliders */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3 text-[11px]">
        <div className="text-xs font-medium text-zinc-300">Filter Preset</div>
        <div className="grid grid-cols-3 gap-1.5">
          {COLOR_PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => onChange({ preset: p.id })}
              className={`py-1.5 rounded-md border transition ${
                adjustments.preset === p.id
                  ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                  : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div>
          <div className="flex justify-between text-zinc-400 mb-0.5">
            <span>Brightness</span>
            <span className="font-mono text-zinc-200">{adjustments.brightness.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={-0.4}
            max={0.4}
            step={0.02}
            value={adjustments.brightness}
            onChange={(e) => onChange({ brightness: parseFloat(e.target.value) })}
            className="w-full h-1.5"
          />
        </div>

        <div>
          <div className="flex justify-between text-zinc-400 mb-0.5">
            <span>Contrast</span>
            <span className="font-mono text-zinc-200">{adjustments.contrast.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.5}
            max={1.8}
            step={0.02}
            value={adjustments.contrast}
            onChange={(e) => onChange({ contrast: parseFloat(e.target.value) })}
            className="w-full h-1.5"
          />
        </div>

        <div>
          <div className="flex justify-between text-zinc-400 mb-0.5">
            <span>Saturation</span>
            <span className="font-mono text-zinc-200">{adjustments.saturation.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={2.2}
            step={0.05}
            value={adjustments.saturation}
            onChange={(e) => onChange({ saturation: parseFloat(e.target.value) })}
            className="w-full h-1.5"
          />
        </div>
      </div>

      {/* Fade Transitions */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5 text-[11px]">
        <div className="text-xs font-medium text-zinc-300">Transitions (Fade)</div>
        <div>
          <div className="flex justify-between text-zinc-400 mb-0.5">
            <span>Fade In</span>
            <span className="font-mono text-zinc-200">{adjustments.fade_in.toFixed(1)}s</span>
          </div>
          <input
            type="range"
            min={0}
            max={3}
            step={0.1}
            value={adjustments.fade_in}
            onChange={(e) => onChange({ fade_in: parseFloat(e.target.value) })}
            className="w-full h-1.5"
          />
        </div>
        <div>
          <div className="flex justify-between text-zinc-400 mb-0.5">
            <span>Fade Out</span>
            <span className="font-mono text-zinc-200">{adjustments.fade_out.toFixed(1)}s</span>
          </div>
          <input
            type="range"
            min={0}
            max={3}
            step={0.1}
            value={adjustments.fade_out}
            onChange={(e) => onChange({ fade_out: parseFloat(e.target.value) })}
            className="w-full h-1.5"
          />
        </div>
      </div>
    </div>
  );
};
