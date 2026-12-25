import React from 'react';
import { Focus, Loader2, RotateCcw, Sliders, Sparkles, Zap } from 'lucide-react';
import {
  AspectRatio,
  ColorPreset,
  DEFAULT_ADJUSTMENTS,
  EXPORT_PRESETS,
  ExportPresetConfig,
  ReframeKeyframe,
  ReframeMode,
  VideoAdjustments,
} from '../types/editor';

interface AdjustTabProps {
  hasProject: boolean;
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

export const AdjustTab: React.FC<AdjustTabProps> = ({
  hasProject,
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
        Upload a video to apply platform presets, Smart Auto-Reframe tracking, speed, and color grading.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-cyan-400" />
          Presets, Reframe & Color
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

        {/* Smart Subject / Face Tracking Trigger */}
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
              : 'No GPU encoder detected — will use CPU libx264'}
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
