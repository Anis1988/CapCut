import React, { useState } from 'react';
import {
  Dices,
  Film,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  UserCheck,
  Wand2,
} from 'lucide-react';
import {
  BackgroundEffectMode,
  DEFAULT_VIDEO_FX,
  MakeupPreset,
  ParticleEffectType,
  StudioEffectItem,
  StudioEffectType,
  VideoFxSettings,
} from '../types/editor';
import { formatTime } from '../utils/time';

interface FxTabProps {
  hasProject: boolean;
  duration: number;
  currentTime: number;
  mediapipeAvailable: boolean;
  frei0rAvailable: boolean;
  videoFx: VideoFxSettings;
  isPreviewing: boolean;
  hasPreviewImage: boolean;
  onChange: (next: VideoFxSettings) => void;
  onPreviewFrame: () => void;
  onClearPreview: () => void;
}

const STUDIO_FX_CATALOG: Array<{ type: StudioEffectType; label: string; desc: string }> = [
  { type: 'glow', label: 'Glow / Bloom', desc: 'Live soft highlight aura' },
  { type: 'light_leak', label: 'Light Leak', desc: 'Warm analog lens flare' },
  { type: 'rgb_split', label: 'RGB Split', desc: 'Color channel shift' },
  { type: 'chromatic_aberration', label: 'Chromatic', desc: 'Edge lens fringe' },
  { type: 'glitch', label: 'Glitch', desc: 'Digital slice jitter' },
  { type: 'camera_shake', label: 'Camera Shake', desc: 'Handheld impact motion' },
  { type: 'zoom_pulse', label: 'Zoom Pulse', desc: 'Rhythmic push-in' },
  { type: 'vhs', label: 'VHS Retro', desc: 'Scanlines & tape tint' },
  { type: 'film_grain', label: 'Film Grain', desc: 'Organic 35mm texture' },
  { type: 'gaussian_blur', label: 'Gaussian Blur', desc: 'Smooth defocus' },
  { type: 'motion_blur', label: 'Motion Blur', desc: 'Directional speed blur' },
];

const MAKEUP_PRESETS: Array<{
  id: MakeupPreset;
  label: string;
  desc: string;
  patch: Partial<VideoFxSettings['makeup']>;
}> = [
  {
    id: 'natural',
    label: 'Natural Glow',
    desc: 'Light smooth + soft tint',
    patch: {
      enabled: true,
      preset: 'natural',
      skin_smooth: 0.42,
      lip_intensity: 0.25,
      lip_color: '#C96A76',
      blush_intensity: 0.22,
      blush_color: '#E88C96',
      eye_brighten: 0.25,
    },
  },
  {
    id: 'soft_glam',
    label: 'Soft Glam',
    desc: 'Smooth + rose lip & blush',
    patch: {
      enabled: true,
      preset: 'soft_glam',
      skin_smooth: 0.62,
      lip_intensity: 0.48,
      lip_color: '#C2465D',
      blush_intensity: 0.38,
      blush_color: '#E57388',
      eye_brighten: 0.4,
    },
  },
  {
    id: 'studio',
    label: 'Studio Clean',
    desc: 'Skin & eyes, no lipstick',
    patch: {
      enabled: true,
      preset: 'studio',
      skin_smooth: 0.55,
      lip_intensity: 0.0,
      blush_intensity: 0.1,
      eye_brighten: 0.35,
    },
  },
  {
    id: 'bold_lip',
    label: 'Bold Lip',
    desc: 'Classic crimson accent',
    patch: {
      enabled: true,
      preset: 'bold_lip',
      skin_smooth: 0.52,
      lip_intensity: 0.68,
      lip_color: '#B81D38',
      blush_intensity: 0.3,
      blush_color: '#DF6D7E',
      eye_brighten: 0.35,
    },
  },
];

const BG_MODES: Array<{ id: BackgroundEffectMode; label: string; desc: string }> = [
  { id: 'none', label: 'Original', desc: 'No BG effect' },
  { id: 'bokeh', label: 'Portrait Bokeh', desc: 'DSLR blur BG' },
  { id: 'bw_bg', label: 'Color Pop', desc: 'B&W background' },
  { id: 'studio_dim', label: 'Studio Dim', desc: 'Darken & blur BG' },
  { id: 'neon_aura', label: 'Neon Aura', desc: 'Glow behind person' },
  { id: 'color_bg', label: 'Studio Color', desc: 'Clean gradient BG' },
];

const PARTICLE_EFFECTS: Array<{ id: ParticleEffectType; label: string; desc: string }> = [
  { id: 'none', label: 'None', desc: 'Off' },
  { id: 'sparkles', label: 'Sparkles', desc: 'Random star glints' },
  { id: 'bokeh_orbs', label: 'Bokeh Orbs', desc: 'Floating light orbs' },
  { id: 'hearts', label: 'Hearts', desc: 'Drifting hearts' },
  { id: 'confetti', label: 'Confetti', desc: 'Party pop' },
  { id: 'snow', label: 'Snow / Dust', desc: 'Gentle drift' },
];

export const FxTab: React.FC<FxTabProps> = ({
  hasProject,
  duration,
  currentTime,
  mediapipeAvailable,
  frei0rAvailable,
  videoFx,
  isPreviewing,
  hasPreviewImage,
  onChange,
  onPreviewFrame,
  onClearPreview,
}) => {
  const [selectedFxType, setSelectedFxType] = useState<StudioEffectType>('glow');

  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video to apply live editing FX (Glow, Light Leak, RGB Split, Glitch, Shake, VHS), AI Makeup, Person Background effects, and random-place animated overlays.
      </div>
    );
  }

  const studioEffects = videoFx.studio_effects || [];
  const anyAiFx =
    videoFx.makeup.enabled ||
    videoFx.background.mode !== 'none' ||
    videoFx.particles.effect !== 'none';

  const patchMakeup = (patch: Partial<VideoFxSettings['makeup']>) =>
    onChange({ ...videoFx, makeup: { ...videoFx.makeup, ...patch } });

  const patchBg = (patch: Partial<VideoFxSettings['background']>) =>
    onChange({ ...videoFx, background: { ...videoFx.background, ...patch } });

  const patchParticles = (patch: Partial<VideoFxSettings['particles']>) =>
    onChange({ ...videoFx, particles: { ...videoFx.particles, ...patch } });

  const addStudioEffect = (type: StudioEffectType) => {
    const meta = STUDIO_FX_CATALOG.find((c) => c.type === type);
    const start = Number(currentTime.toFixed(2));
    const end = Math.min(duration, Number((start + 4.0).toFixed(2)));
    const item: StudioEffectItem = {
      id: `fx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      label: meta?.label || type,
      enabled: true,
      intensity: 0.65,
      speed: 1.0,
      start,
      end: end > start ? end : duration,
    };
    onChange({ ...videoFx, studio_effects: [...studioEffects, item] });
  };

  const updateStudioEffect = (id: string, patch: Partial<StudioEffectItem>) => {
    onChange({
      ...videoFx,
      studio_effects: studioEffects.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    });
  };

  const removeStudioEffect = (id: string) => {
    onChange({
      ...videoFx,
      studio_effects: studioEffects.filter((item) => item.id !== id),
    });
  };

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      {/* Header & Badges */}
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <Wand2 className="w-3.5 h-3.5 text-fuchsia-400" />
          Live Studio FX & AI
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
            Live Canvas
          </span>
          {frei0rAvailable && (
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              frei0r
            </span>
          )}
          {(anyAiFx || studioEffects.length > 0) && (
            <button
              onClick={() => onChange(DEFAULT_VIDEO_FX)}
              className="text-[11px] text-zinc-400 hover:text-zinc-200 flex items-center gap-0.5"
            >
              <RotateCcw className="w-3 h-3" /> Reset
            </button>
          )}
        </div>
      </div>

      {/* 1. Real-Time Editing FX Track (Applied Live on Canvas + Export) */}
      <div className="p-3 rounded-xl bg-studio-bg border border-cyan-500/30 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-cyan-200 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            Real-Time FX Track ({studioEffects.length})
          </div>
          <span className="text-[10px] text-zinc-400">Live while scrubbing</span>
        </div>

        <div className="flex gap-1.5">
          <select
            value={selectedFxType}
            onChange={(e) => setSelectedFxType(e.target.value as StudioEffectType)}
            className="flex-1 bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-100"
          >
            {STUDIO_FX_CATALOG.map((c) => (
              <option key={c.type} value={c.type}>
                {c.label} — {c.desc}
              </option>
            ))}
          </select>
          <button
            onClick={() => addStudioEffect(selectedFxType)}
            className="px-2.5 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-zinc-950 text-xs font-semibold flex items-center gap-1 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </div>

        {studioEffects.length > 0 && (
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {studioEffects.map((fx) => (
              <div
                key={fx.id}
                className="p-2.5 rounded-lg bg-studio-panel border border-studio-border space-y-2 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 font-semibold text-zinc-100 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fx.enabled}
                      onChange={(e) => updateStudioEffect(fx.id, { enabled: e.target.checked })}
                      className="accent-cyan-400"
                    />
                    {fx.label}
                  </label>
                  <button
                    onClick={() => removeStudioEffect(fx.id)}
                    className="text-zinc-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div>
                  <div className="flex justify-between text-zinc-400 mb-0.5">
                    <span>Intensity</span>
                    <span className="font-mono text-zinc-200">{Math.round(fx.intensity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.05}
                    value={fx.intensity}
                    onChange={(e) =>
                      updateStudioEffect(fx.id, { intensity: parseFloat(e.target.value) })
                    }
                    className="w-full h-1.5"
                  />
                </div>

                <div className="flex items-center justify-between gap-1.5 text-[10px] text-zinc-400">
                  <span className="font-mono">
                    {formatTime(fx.start, true)} → {formatTime(fx.end || duration, true)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        updateStudioEffect(fx.id, { start: Number(currentTime.toFixed(2)) })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-cyan-400"
                    >
                      In
                    </button>
                    <button
                      onClick={() =>
                        updateStudioEffect(fx.id, { end: Number(currentTime.toFixed(2)) })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-cyan-400"
                    >
                      Out
                    </button>
                    <button
                      onClick={() => updateStudioEffect(fx.id, { start: 0, end: duration })}
                      className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-cyan-400"
                    >
                      Full
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Instant AI Frame Preview */}
      {anyAiFx && (
        <div className="flex gap-2">
          <button
            onClick={onPreviewFrame}
            disabled={isPreviewing}
            className="flex-1 py-2 rounded-lg bg-fuchsia-400 hover:bg-fuchsia-300 disabled:opacity-60 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition shadow"
          >
            {isPreviewing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Rendering AI FX Frame...
              </>
            ) : (
              <>
                <Film className="w-3.5 h-3.5" /> Snapshot AI Makeup / BG
              </>
            )}
          </button>
          {hasPreviewImage && (
            <button
              onClick={onClearPreview}
              className="px-3 py-2 rounded-lg bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border text-xs"
            >
              Live Video
            </button>
          )}
        </div>
      )}

      {/* 2. AI Makeup & Beauty (Auto-Detect Face) */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3">
        <div className="flex items-center justify-between">
          <label className="flex items-center justify-between flex-1 cursor-pointer">
            <div>
              <div className="text-xs font-semibold text-white">AI Makeup & Beauty Filter</div>
              <div className="text-[10px] text-zinc-500">
                {mediapipeAvailable ? 'MediaPipe FaceMesh' : 'OpenCV Face'} · Snapshot preview + Export
              </div>
            </div>
            <input
              type="checkbox"
              checked={videoFx.makeup.enabled}
              onChange={(e) => patchMakeup({ enabled: e.target.checked })}
              className="accent-fuchsia-400 w-4 h-4"
            />
          </label>
        </div>

        {videoFx.makeup.enabled && (
          <div className="space-y-3 pt-1">
            <div className="grid grid-cols-2 gap-1.5">
              {MAKEUP_PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => patchMakeup(p.patch)}
                  className={`p-2 rounded-lg border text-left transition ${
                    videoFx.makeup.preset === p.id
                      ? 'bg-fuchsia-500/15 border-fuchsia-400 text-fuchsia-200'
                      : 'bg-studio-panel border-studio-border text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  <div className="text-[11px] font-semibold">{p.label}</div>
                  <div className="text-[9px] opacity-75">{p.desc}</div>
                </button>
              ))}
            </div>

            <div className="space-y-2 text-[11px]">
              <div>
                <div className="flex justify-between text-zinc-400 mb-0.5">
                  <span>Skin Smoothing</span>
                  <span className="font-mono text-zinc-200">
                    {Math.round(videoFx.makeup.skin_smooth * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={videoFx.makeup.skin_smooth}
                  onChange={(e) =>
                    patchMakeup({ skin_smooth: parseFloat(e.target.value), preset: 'custom' })
                  }
                  className="w-full h-1.5"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-zinc-400 mb-0.5">
                  <span className="flex items-center gap-1.5">
                    Lipstick Tint
                    <input
                      type="color"
                      value={videoFx.makeup.lip_color}
                      onChange={(e) =>
                        patchMakeup({ lip_color: e.target.value, preset: 'custom' })
                      }
                      className="w-4 h-4 rounded border border-studio-border bg-transparent cursor-pointer"
                    />
                  </span>
                  <span className="font-mono text-zinc-200">
                    {Math.round(videoFx.makeup.lip_intensity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={videoFx.makeup.lip_intensity}
                  onChange={(e) =>
                    patchMakeup({ lip_intensity: parseFloat(e.target.value), preset: 'custom' })
                  }
                  className="w-full h-1.5"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-zinc-400 mb-0.5">
                  <span className="flex items-center gap-1.5">
                    Cheek Blush
                    <input
                      type="color"
                      value={videoFx.makeup.blush_color}
                      onChange={(e) =>
                        patchMakeup({ blush_color: e.target.value, preset: 'custom' })
                      }
                      className="w-4 h-4 rounded border border-studio-border bg-transparent cursor-pointer"
                    />
                  </span>
                  <span className="font-mono text-zinc-200">
                    {Math.round(videoFx.makeup.blush_intensity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={videoFx.makeup.blush_intensity}
                  onChange={(e) =>
                    patchMakeup({ blush_intensity: parseFloat(e.target.value), preset: 'custom' })
                  }
                  className="w-full h-1.5"
                />
              </div>

              <div>
                <div className="flex justify-between text-zinc-400 mb-0.5">
                  <span>Eye Brighten</span>
                  <span className="font-mono text-zinc-200">
                    {Math.round(videoFx.makeup.eye_brighten * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={videoFx.makeup.eye_brighten}
                  onChange={(e) =>
                    patchMakeup({ eye_brighten: parseFloat(e.target.value), preset: 'custom' })
                  }
                  className="w-full h-1.5"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3. Auto-Person Background Effects */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <UserCheck className="w-3.5 h-3.5 text-cyan-400" />
          Background Effects (Auto-Detect Person)
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {BG_MODES.map((m) => (
            <button
              key={m.id}
              onClick={() => patchBg({ mode: m.id })}
              className={`p-2 rounded-lg border text-left transition ${
                videoFx.background.mode === m.id
                  ? 'bg-cyan-400/15 border-cyan-400 text-cyan-200'
                  : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <div className="text-[11px] font-semibold">{m.label}</div>
              <div className="text-[9px] opacity-75">{m.desc}</div>
            </button>
          ))}
        </div>

        {videoFx.background.mode === 'bokeh' && (
          <div className="text-[11px] pt-1">
            <div className="flex justify-between text-zinc-400 mb-0.5">
              <span>Background Blur Strength</span>
              <span className="font-mono text-zinc-200">
                {Math.round(videoFx.background.blur_strength * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={videoFx.background.blur_strength}
              onChange={(e) => patchBg({ blur_strength: parseFloat(e.target.value) })}
              className="w-full h-1.5"
            />
          </div>
        )}

        {videoFx.background.mode === 'color_bg' && (
          <label className="flex items-center justify-between text-xs text-zinc-300 pt-1">
            <span>Studio Backdrop Color</span>
            <input
              type="color"
              value={videoFx.background.bg_color}
              onChange={(e) => patchBg({ bg_color: e.target.value })}
              className="w-10 h-6 rounded bg-studio-panel border border-studio-border cursor-pointer"
            />
          </label>
        )}

        {videoFx.background.mode === 'neon_aura' && (
          <label className="flex items-center justify-between text-xs text-zinc-300 pt-1">
            <span>Neon Glow Color</span>
            <input
              type="color"
              value={videoFx.background.aura_color}
              onChange={(e) => patchBg({ aura_color: e.target.value })}
              className="w-10 h-6 rounded bg-studio-panel border border-studio-border cursor-pointer"
            />
          </label>
        )}
      </div>

      {/* 4. Random-Place Animated FX */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            Random-Place Animated FX
          </div>
          {videoFx.particles.effect !== 'none' && (
            <button
              onClick={() => patchParticles({ seed: Math.floor(Math.random() * 9999) + 1 })}
              className="flex items-center gap-1 text-[10px] text-amber-300 hover:text-amber-200"
            >
              <Dices className="w-3.5 h-3.5" /> Shuffle Spots
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {PARTICLE_EFFECTS.map((p) => (
            <button
              key={p.id}
              onClick={() => patchParticles({ effect: p.id })}
              className={`p-1.5 rounded-lg border text-left transition ${
                videoFx.particles.effect === p.id
                  ? 'bg-amber-400/15 border-amber-400 text-amber-200'
                  : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <div className="text-[11px] font-semibold">{p.label}</div>
              <div className="text-[9px] opacity-75 leading-tight">{p.desc}</div>
            </button>
          ))}
        </div>

        {videoFx.particles.effect !== 'none' && (
          <div className="space-y-2 pt-1 text-[11px]">
            <div>
              <div className="flex justify-between text-zinc-400 mb-0.5">
                <span>Effect Density</span>
                <span className="font-mono text-zinc-200">
                  {Math.round(videoFx.particles.density * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.15}
                max={1}
                step={0.05}
                value={videoFx.particles.density}
                onChange={(e) => patchParticles({ density: parseFloat(e.target.value) })}
                className="w-full h-1.5"
              />
            </div>

            <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-studio-panel border border-studio-border text-zinc-200 cursor-pointer">
              <span>Place Effects Behind Person (3D Depth)</span>
              <input
                type="checkbox"
                checked={videoFx.particles.behind_person}
                onChange={(e) => patchParticles({ behind_person: e.target.checked })}
                className="accent-amber-400"
              />
            </label>
          </div>
        )}
      </div>
    </div>
  );
};
