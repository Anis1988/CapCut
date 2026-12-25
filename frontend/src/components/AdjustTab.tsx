import React from 'react';
import { Focus, Loader2, Maximize2, RotateCcw, Sliders, Sparkles, Sun, Zap } from 'lucide-react';
import {
  AspectRatio,
  ColorPreset,
  DEFAULT_ADJUSTMENTS,
  EXPORT_PRESETS,
  ExportPresetConfig,
  HdrMode,
  ReframeKeyframe,
  ReframeMode,
  VideoAdjustments,
} from '../types/editor';

interface AdjustTabProps {
  hasProject: boolean;
  isHdr: boolean;
  hardwareEncoder: string | null;
  adjustments: VideoAdjustments;
  reframeKeyframes: ReframeKeyframe[];
  reframeMeta: { detector: string; faceHits: number } | null;
  isTrackingReframe: boolean;
  onChange: (patch: Partial<VideoAdjustments>) => void;
  onApplyPreset: (preset: ExportPresetConfig) => void;
  onRunSmartReframe: () => void;
}

const RATIOS: AspectRatio[] = ['original', '16:9', '9:16', '1:1', '4:5'];
const REFRAME_MODES: Array<{ id: ReframeMode; label: string }> = [
  { id: 'crop', label: 'Center Crop' },
  { id: 'smart', label: 'Smart Track' },
  { id: 'blur', label: 'Blur BG' },
  { id: 'fit', label: 'Letterbox' },
];
const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];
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
  hardwareEncoder,
  adjustments,
  reframeKeyframes,
  reframeMeta,
  isTrackingReframe,
  onChange,
  onApplyPreset,
  onRunSmartReframe,
}) => {
  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video to apply platform presets, Smart Auto-Reframe tracking, HDR mastering, punch-in jump cuts, and color grading.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-cyan-400" />
          Presets, Mastering & Color
        </div>
        <button
          onClick={() => onChange(DEFAULT_ADJUSTMENTS)}
          className="flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
        >
          <RotateCcw className="w-3 h-3" /> Reset
        </button>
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

      {/* Pro Video Mastering: HDR, Detail Restore, Jump-Cut Punch-In */}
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

        {/* HDR Color Pipeline */}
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

        {/* Detail Restoration */}
        <label className="flex items-start justify-between gap-2 cursor-pointer pt-1">
          <div>
            <div className="text-xs text-zinc-200 font-medium">Detail Restore & Chroma Denoise</div>
            <div className="text-[10px] text-zinc-500">
              Cleans sensor grain (`hqdn3d`) + subtle micro-sharpening
            </div>
          </div>
          <input
            type="checkbox"
            checked={adjustments.detail_enhance}
            onChange={(e) => onChange({ detail_enhance: e.target.checked })}
            className="mt-1 accent-cyan-400"
          />
        </label>

        {/* Alternating Jump-Cut Punch-In Zoom */}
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
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Tracking Face & Subject Motion...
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

      {/* Speed Control */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2">
        <div className="flex justify-between text-xs">
          <span className="font-medium text-zinc-300">Playback Speed</span>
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
