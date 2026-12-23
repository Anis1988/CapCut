import React from 'react';
import { RotateCcw, Sliders } from 'lucide-react';
import {
  AspectRatio,
  ColorPreset,
  DEFAULT_ADJUSTMENTS,
  ReframeMode,
  VideoAdjustments,
} from '../types/editor';

interface AdjustTabProps {
  hasProject: boolean;
  adjustments: VideoAdjustments;
  onChange: (patch: Partial<VideoAdjustments>) => void;
}

const RATIOS: AspectRatio[] = ['original', '16:9', '9:16', '1:1', '4:5'];
const REFRAME_MODES: Array<{ id: ReframeMode; label: string }> = [
  { id: 'crop', label: 'Crop Fill' },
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

export const AdjustTab: React.FC<AdjustTabProps> = ({ hasProject, adjustments, onChange }) => {
  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video to adjust aspect ratio, speed, color grading, and transitions.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5 text-cyan-400" />
          Video & Reframe
        </div>
        <button
          onClick={() => onChange(DEFAULT_ADJUSTMENTS)}
          className="flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
        >
          <RotateCcw className="w-3 h-3" /> Reset
        </button>
      </div>

      {/* Aspect Ratio & Reframe */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5">
        <div className="text-[11px] font-medium text-zinc-300">Aspect Ratio (Canvas)</div>
        <div className="grid grid-cols-5 gap-1">
          {RATIOS.map((r) => (
            <button
              key={r}
              onClick={() => onChange({ aspect_ratio: r })}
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
        <div className="grid grid-cols-3 gap-1.5">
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
      </div>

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
