import React from 'react';
import {
  Brush,
  Crosshair,
  Eraser,
  Eye,
  EyeOff,
  Lasso,
  Layers,
  Loader2,
  Scan,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { RemovalMethod, RemovalRegion, RemovalTool } from '../types/editor';
import { formatTime } from '../utils/time';

interface ObjectEraseTabProps {
  hasProject: boolean;
  duration: number;
  currentTime: number;
  opencvAvailable: boolean;
  lamaAvailable: boolean;
  drawMode: boolean;
  activeTool: RemovalTool;
  brushSize: number;
  defaultMethod: RemovalMethod;
  regions: RemovalRegion[];
  isPreviewing: boolean;
  hasPreviewImage: boolean;
  onToggleDrawMode: (enabled: boolean) => void;
  onChangeTool: (tool: RemovalTool) => void;
  onChangeBrushSize: (size: number) => void;
  onChangeDefaultMethod: (method: RemovalMethod) => void;
  onUpdateRegion: (id: string, patch: Partial<RemovalRegion>) => void;
  onDeleteRegion: (id: string) => void;
  onClearAll: () => void;
  onPreviewFrame: () => void;
  onClearPreview: () => void;
}

const TOOLS: Array<{ id: RemovalTool; label: string; desc: string; icon: React.ReactNode }> = [
  { id: 'lasso', label: 'Circle / Lasso', desc: 'Draw around object', icon: <Lasso className="w-3.5 h-3.5" /> },
  { id: 'brush', label: 'Highlight Brush', desc: 'Paint over object', icon: <Brush className="w-3.5 h-3.5" /> },
  { id: 'box', label: 'Box Select', desc: 'Drag rectangle', icon: <Square className="w-3.5 h-3.5" /> },
];

const METHODS: Array<{ id: RemovalMethod; label: string; desc: string }> = [
  { id: 'lama', label: 'AI LaMa', desc: 'Neural texture fill' },
  { id: 'inpaint', label: 'Fast Telea', desc: 'Quick OpenCV fill' },
  { id: 'blur', label: 'Soft Blur', desc: 'Privacy feather' },
  { id: 'delogo', label: 'FFmpeg Delogo', desc: 'Instant blend' },
];

export const ObjectEraseTab: React.FC<ObjectEraseTabProps> = ({
  hasProject,
  duration,
  currentTime,
  opencvAvailable,
  lamaAvailable,
  drawMode,
  activeTool,
  brushSize,
  defaultMethod,
  regions,
  isPreviewing,
  hasPreviewImage,
  onToggleDrawMode,
  onChangeTool,
  onChangeBrushSize,
  onChangeDefaultMethod,
  onUpdateRegion,
  onDeleteRegion,
  onClearAll,
  onPreviewFrame,
  onClearPreview,
}) => {
  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video, then circle or brush over any unwanted object on the preview player to erase it with flicker-free AI LaMa inpainting, clean-plate lock, and motion tracking.
      </div>
    );
  }

  const enabledCount = regions.filter((r) => r.enabled).length;

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      {/* Draw Mode Toggle */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Eraser className="w-3.5 h-3.5 text-rose-400" />
            Magic Object Eraser
          </div>
          {lamaAvailable ? (
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              Big-LaMa AI Ready
            </span>
          ) : (
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-studio-border">
              OpenCV Inpaint
            </span>
          )}
        </div>

        <button
          onClick={() => onToggleDrawMode(!drawMode)}
          className={`w-full py-2 rounded-lg font-semibold text-xs flex items-center justify-center gap-2 transition ${
            drawMode
              ? 'bg-rose-500 hover:bg-rose-400 text-white shadow'
              : 'bg-cyan-400 hover:bg-cyan-300 text-zinc-950'
          }`}
        >
          <Eraser className="w-4 h-4" />
          {drawMode ? 'Drawing Active — Circle Object on Video' : 'Start Drawing on Video'}
        </button>

        <p className="text-[11px] text-zinc-400 leading-relaxed">
          Circle around any object. Use <strong>Static Clean-Plate</strong> for tripod shots (zero flicker + 10× faster) or <strong>Track Motion</strong> for moving objects.
        </p>

        {/* Drawing Tool Picker */}
        <div className="grid grid-cols-3 gap-1.5">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                onChangeTool(t.id);
                onToggleDrawMode(true);
              }}
              className={`p-2 rounded-lg border text-left transition ${
                activeTool === t.id
                  ? 'bg-cyan-400/15 border-cyan-400 text-cyan-200'
                  : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <div className="flex items-center gap-1 text-[11px] font-semibold">
                {t.icon}
                <span className="truncate">{t.label}</span>
              </div>
              <div className="text-[9px] text-zinc-500 mt-0.5">{t.desc}</div>
            </button>
          ))}
        </div>

        {activeTool === 'brush' && (
          <div className="text-[11px]">
            <div className="flex justify-between text-zinc-400 mb-0.5">
              <span>Brush Thickness</span>
              <span className="font-mono text-zinc-200">{Math.round(brushSize * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.015}
              max={0.12}
              step={0.005}
              value={brushSize}
              onChange={(e) => onChangeBrushSize(parseFloat(e.target.value))}
              className="w-full h-1.5"
            />
          </div>
        )}

        {/* Fill Method */}
        <div className="space-y-1.5">
          <div className="text-[11px] text-zinc-400">Removal Method</div>
          <div className="grid grid-cols-2 gap-1.5">
            {METHODS.map((m) => (
              <button
                key={m.id}
                onClick={() => onChangeDefaultMethod(m.id)}
                className={`p-1.5 rounded-lg border text-left transition ${
                  defaultMethod === m.id
                    ? 'bg-emerald-500/15 border-emerald-400 text-emerald-200'
                    : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <div className="text-[11px] font-semibold">
                  {m.label}
                  {m.id === 'lama' && !lamaAvailable ? ' (fallback)' : ''}
                </div>
                <div className="text-[9px] text-zinc-500 leading-tight">{m.desc}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Instant Single-Frame Removal Preview */}
        {enabledCount > 0 && opencvAvailable && (
          <div className="flex gap-2 pt-1">
            <button
              onClick={onPreviewFrame}
              disabled={isPreviewing}
              className="flex-1 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition"
            >
              {isPreviewing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Inpainting Frame...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" /> Preview Erase Now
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
      </div>

      {/* Highlighted Regions List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-300">
            Highlighted Objects ({regions.length})
          </span>
          {regions.length > 0 && (
            <button
              onClick={onClearAll}
              className="text-[11px] text-zinc-500 hover:text-rose-400"
            >
              Clear All
            </button>
          )}
        </div>

        {regions.length === 0 ? (
          <div className="p-3 rounded-xl bg-studio-bg border border-studio-border text-[11px] text-zinc-500 text-center">
            No areas highlighted yet. Click <strong>Start Drawing on Video</strong> and circle around an object.
          </div>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {regions.map((reg) => (
              <div
                key={reg.id}
                className="p-2.5 rounded-xl bg-studio-bg border border-studio-border space-y-2"
              >
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => onUpdateRegion(reg.id, { enabled: !reg.enabled })}
                    title={reg.enabled ? 'Hide mask' : 'Enable mask'}
                    className={`p-1 rounded ${reg.enabled ? 'text-cyan-400' : 'text-zinc-600'}`}
                  >
                    {reg.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                  <input
                    type="text"
                    value={reg.label}
                    onChange={(e) => onUpdateRegion(reg.id, { label: e.target.value })}
                    className="flex-1 min-w-0 bg-studio-panel border border-studio-border rounded px-2 py-1 text-xs text-zinc-100"
                  />
                  <select
                    value={reg.method}
                    onChange={(e) =>
                      onUpdateRegion(reg.id, { method: e.target.value as RemovalMethod })
                    }
                    className="bg-studio-panel border border-studio-border rounded px-1.5 py-1 text-[10px] text-zinc-300"
                  >
                    <option value="lama">AI LaMa</option>
                    <option value="inpaint">Telea</option>
                    <option value="blur">Blur</option>
                    <option value="delogo">Delogo</option>
                  </select>
                  <button
                    onClick={() => onDeleteRegion(reg.id)}
                    className="text-zinc-500 hover:text-rose-400 p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Quality & Anti-Flicker Options */}
                <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                  <label
                    title="Inpaints once and blends with light adaptation — zero shimmer & 10× faster for stationary camera shots"
                    className={`flex items-center justify-between px-2 py-1 rounded-lg border cursor-pointer ${
                      reg.clean_plate
                        ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200'
                        : 'bg-studio-panel/70 border-studio-border text-zinc-300'
                    }`}
                  >
                    <span className="flex items-center gap-1 truncate">
                      <Layers className="w-3 h-3 shrink-0" /> Clean-Plate
                    </span>
                    <input
                      type="checkbox"
                      checked={Boolean(reg.clean_plate)}
                      onChange={(e) =>
                        onUpdateRegion(reg.id, {
                          clean_plate: e.target.checked,
                          track_motion: e.target.checked ? false : reg.track_motion,
                        })
                      }
                      className="accent-emerald-400"
                    />
                  </label>

                  <label
                    title="Tracks a moving object across frames from the anchor timestamp"
                    className={`flex items-center justify-between px-2 py-1 rounded-lg border cursor-pointer ${
                      reg.track_motion
                        ? 'bg-cyan-500/15 border-cyan-400/50 text-cyan-200'
                        : 'bg-studio-panel/70 border-studio-border text-zinc-300'
                    }`}
                  >
                    <span className="flex items-center gap-1 truncate">
                      <Crosshair className="w-3 h-3 shrink-0" /> Track Move
                    </span>
                    <input
                      type="checkbox"
                      checked={Boolean(reg.track_motion)}
                      onChange={(e) =>
                        onUpdateRegion(reg.id, {
                          track_motion: e.target.checked,
                          clean_plate: e.target.checked ? false : reg.clean_plate,
                          anchor_time: e.target.checked ? reg.anchor_time || currentTime : reg.anchor_time,
                        })
                      }
                      className="accent-cyan-400"
                    />
                  </label>

                  <label
                    title="Auto-hugs your rough circle/box tightly to the object's real contour (GrabCut)"
                    className="flex items-center justify-between px-2 py-1 rounded-lg bg-studio-panel/70 border border-studio-border text-zinc-300 cursor-pointer"
                  >
                    <span className="flex items-center gap-1 truncate">
                      <Scan className="w-3 h-3 text-amber-400 shrink-0" /> Smart Edge
                    </span>
                    <input
                      type="checkbox"
                      checked={Boolean(reg.smart_silhouette)}
                      onChange={(e) =>
                        onUpdateRegion(reg.id, { smart_silhouette: e.target.checked })
                      }
                      className="accent-amber-400"
                    />
                  </label>

                  <label
                    title="Blends consecutive dynamic LaMa frames to stop background texture shimmer"
                    className="flex items-center justify-between px-2 py-1 rounded-lg bg-studio-panel/70 border border-studio-border text-zinc-300 cursor-pointer"
                  >
                    <span className="truncate">Anti-Flicker</span>
                    <input
                      type="checkbox"
                      checked={reg.temporal_stabilize !== false}
                      disabled={Boolean(reg.clean_plate)}
                      onChange={(e) =>
                        onUpdateRegion(reg.id, { temporal_stabilize: e.target.checked })
                      }
                      className="accent-cyan-400"
                    />
                  </label>
                </div>

                {/* Active Time Range */}
                <div className="flex items-center justify-between gap-1.5 text-[10px] text-zinc-400">
                  <span className="font-mono">
                    {formatTime(reg.start, true)} → {formatTime(reg.end || duration, true)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        onUpdateRegion(reg.id, {
                          start: Number(Math.min(currentTime, Math.max(0, (reg.end || duration) - 0.1)).toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-panel border border-studio-border hover:border-cyan-400 text-zinc-300"
                    >
                      In
                    </button>
                    <button
                      onClick={() =>
                        onUpdateRegion(reg.id, {
                          end: Number(Math.max(currentTime, reg.start + 0.1).toFixed(2)),
                        })
                      }
                      className="px-1.5 py-0.5 rounded bg-studio-panel border border-studio-border hover:border-cyan-400 text-zinc-300"
                    >
                      Out
                    </button>
                    <button
                      onClick={() => onUpdateRegion(reg.id, { start: 0, end: duration })}
                      className="px-1.5 py-0.5 rounded bg-studio-panel border border-studio-border hover:border-cyan-400 text-zinc-300"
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
    </div>
  );
};
