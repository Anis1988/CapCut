import React from 'react';
import {
  BookA,
  BookOpen,
  Check,
  Cpu,
  Crown,
  Download,
  Film,
  FolderOpen,
  Layers,
  LayoutGrid,
  Palette,
  Redo2,
  Scissors,
  Shield,
  SplitSquareHorizontal,
  Undo2,
  Upload,
  Zap,
} from 'lucide-react';
import { AspectRatio, HealthInfo, ProjectMetadata } from '../types/editor';
import { formatTime } from '../utils/time';

interface TopBarProps {
  project: ProjectMetadata | null;
  health: HealthInfo | null;
  effectiveDuration: number;
  aspectRatio: AspectRatio;
  showSafeZone: boolean;
  isMaxQuality: boolean;
  saveStatus: 'idle' | 'saving' | 'saved';
  canUndo: boolean;
  canRedo: boolean;
  onAspectRatioChange: (ratio: AspectRatio) => void;
  onToggleSafeZone: () => void;
  onApplyMaxQuality: () => void;
  onOpenProjects: () => void;
  onOpenStitch: () => void;
  onOpenTemplates: () => void;
  onOpenBeforeAfter: () => void;
  onOpenStyles: () => void;
  onOpenDictionary: () => void;
  onOpenGuide: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onNewUpload: () => void;
  onOpenExport: () => void;
}

const RATIOS: Array<{ value: AspectRatio; label: string }> = [
  { value: 'original', label: 'Orig' },
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '1:1', label: '1:1' },
  { value: '4:5', label: '4:5' },
];

export const TopBar: React.FC<TopBarProps> = ({
  project,
  health,
  effectiveDuration,
  aspectRatio,
  showSafeZone,
  isMaxQuality,
  saveStatus,
  canUndo,
  canRedo,
  onAspectRatioChange,
  onToggleSafeZone,
  onApplyMaxQuality,
  onOpenProjects,
  onOpenStitch,
  onOpenTemplates,
  onOpenBeforeAfter,
  onOpenStyles,
  onOpenDictionary,
  onOpenGuide,
  onUndo,
  onRedo,
  onNewUpload,
  onOpenExport,
}) => {
  const savedSeconds = project ? Math.max(0, project.duration - effectiveDuration) : 0;

  return (
    <header className="h-14 shrink-0 border-b border-studio-border bg-studio-panel px-3 flex items-center justify-between gap-2 select-none">
      {/* Left: Brand, Projects, Templates, Stitch, Before/After, Styles, Vocab, Guide */}
      <div className="flex items-center gap-1.5 min-w-0">
        <div className="flex items-center gap-2 shrink-0 mr-0.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-400 to-teal-500 flex items-center justify-center text-zinc-950 font-bold shadow-sm">
            <Scissors className="w-4 h-4 stroke-[2.5]" />
          </div>
          <div className="hidden sm:block">
            <div className="text-sm font-semibold tracking-tight text-white leading-none">
              CapCut Studio
            </div>
            <div className="text-[10px] text-zinc-400 mt-0.5 flex items-center gap-1">
              {health?.hardware_encoder ? (
                <>
                  <Zap className="w-2.5 h-2.5 text-emerald-400" />
                  <span className="text-emerald-300">
                    {health.hevc_encoder ? 'Apple GPU + 10-bit' : 'GPU Ready'}
                  </span>
                </>
              ) : (
                <>
                  <Cpu className="w-2.5 h-2.5 text-zinc-500" />
                  <span>Local AI</span>
                </>
              )}
            </div>
          </div>
        </div>

        <button
          onClick={onOpenProjects}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border transition shrink-0"
          title="Open recent auto-saved projects"
        >
          <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
          <span className="hidden xl:inline">Projects</span>
        </button>

        <button
          onClick={onOpenTemplates}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-gradient-to-r from-cyan-500/15 to-fuchsia-500/15 hover:from-cyan-500/25 hover:to-fuchsia-500/25 text-cyan-200 border border-cyan-400/40 transition shrink-0"
          title="Top 10 CapCut Video Templates — apply viral looks, FX & captions in 1 click"
        >
          <LayoutGrid className="w-3.5 h-3.5 text-cyan-300" />
          <span className="hidden md:inline">Templates</span>
        </button>

        <button
          onClick={onOpenStitch}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-amber-200 border border-amber-500/35 transition shrink-0"
          title="1-Sec Product Video Montage or Multi-Clip Stitcher"
        >
          <Layers className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden md:inline">Stitch</span>
        </button>

        <button
          onClick={onOpenBeforeAfter}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-fuchsia-200 border border-fuchsia-500/35 transition shrink-0"
          title="Create a Before & After animated slider wipe or side-by-side reveal"
        >
          <SplitSquareHorizontal className="w-3.5 h-3.5 text-fuchsia-400" />
          <span className="hidden lg:inline">Before/After</span>
        </button>

        <button
          onClick={onOpenStyles}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border transition shrink-0"
          title="One-click Makeup & Nursing styles or save your own preset"
        >
          <Palette className="w-3.5 h-3.5 text-fuchsia-400" />
          <span className="hidden xl:inline">Styles</span>
        </button>

        <button
          onClick={onOpenDictionary}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-emerald-200 border border-emerald-500/35 transition shrink-0"
          title="Custom Makeup Brands & Nursing/NCLEX Spell-Boost Dictionary"
        >
          <BookA className="w-3.5 h-3.5 text-emerald-400" />
          <span className="hidden 2xl:inline">Vocab</span>
        </button>

        <button
          onClick={onOpenGuide}
          className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border transition shrink-0"
          title="Open the simple plain-English feature guide"
        >
          <BookOpen className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden 2xl:inline">Guide</span>
        </button>

        {project && (
          <>
            <div className="h-6 w-px bg-studio-border hidden 2xl:block" />
            <div className="hidden 2xl:flex items-center gap-2 min-w-0">
              <Film className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span className="text-xs font-medium text-zinc-200 truncate max-w-[90px]">
                {project.filename}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-studio-elevated text-zinc-300 border border-studio-border shrink-0">
                {formatTime(project.duration)} → <strong className="text-cyan-400">{formatTime(effectiveDuration)}</strong>
              </span>
              {savedSeconds >= 0.5 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                  -{formatTime(savedSeconds)}
                </span>
              )}
              {saveStatus === 'saved' && (
                <span className="text-[10px] text-zinc-500 flex items-center gap-0.5 shrink-0">
                  <Check className="w-3 h-3 text-emerald-400" /> Saved
                </span>
              )}
            </div>
          </>
        )}
      </div>

      {/* Center: Quick Aspect Ratio Switcher, Safe Zone & 1-Click Max Quality */}
      {project && (
        <div className="hidden lg:flex items-center gap-1.5">
          <div className="flex items-center gap-0.5 bg-studio-bg p-1 rounded-lg border border-studio-border">
            {RATIOS.map((r) => (
              <button
                key={r.value}
                onClick={() => onAspectRatioChange(r.value)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition ${
                  aspectRatio === r.value
                    ? 'bg-cyan-400/20 text-cyan-300 border border-cyan-400/40'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <button
            onClick={onToggleSafeZone}
            title="Show TikTok / Reels / Shorts UI safe-zone danger overlay"
            className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1 transition ${
              showSafeZone
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/45'
                : 'bg-studio-bg text-zinc-400 border-studio-border hover:text-zinc-200'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            Safe
          </button>

          <button
            onClick={onApplyMaxQuality}
            title="Toggle Max Quality ON/OFF (Whisper Large-v3 Max, Silero VAD, Master VideoToolbox HEVC 10-bit Q88, 320k Audio, Broadcast Vocal Polish, AI LaMa)"
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1 transition ${
              isMaxQuality
                ? 'bg-gradient-to-r from-amber-400/20 to-emerald-400/20 text-amber-200 border-amber-400/60 shadow-sm'
                : 'bg-studio-bg text-amber-300/90 border-amber-500/30 hover:border-amber-400 hover:bg-amber-500/10'
            }`}
          >
            <Crown className="w-3.5 h-3.5 text-amber-400" />
            {isMaxQuality ? 'Max: ON' : 'Max'}
          </button>
        </div>
      )}

      {/* Right: Undo/Redo, New Video & Export */}
      <div className="flex items-center gap-1.5 shrink-0">
        {project && (
          <>
            <div className="flex items-center gap-0.5 mr-0.5">
              <button
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo (Cmd/Ctrl+Z)"
                className="p-1.5 rounded-lg text-zinc-300 hover:bg-studio-elevated disabled:opacity-30 transition"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo (Cmd/Ctrl+Shift+Z)"
                className="p-1.5 rounded-lg text-zinc-300 hover:bg-studio-elevated disabled:opacity-30 transition"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>
            <button
              onClick={onNewUpload}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border transition"
              title="Back to Upload Page"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">New</span>
            </button>
            <button
              onClick={onOpenExport}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-cyan-400 hover:bg-cyan-300 text-zinc-950 transition shadow-sm"
            >
              <Download className="w-3.5 h-3.5 stroke-[2.5]" />
              Export
            </button>
          </>
        )}
      </div>
    </header>
  );
};
