import React from 'react';
import {
  Download,
  Film,
  Redo2,
  Scissors,
  Undo2,
  Upload,
} from 'lucide-react';
import { AspectRatio, ProjectMetadata } from '../types/editor';
import { formatTime } from '../utils/time';

interface TopBarProps {
  project: ProjectMetadata | null;
  effectiveDuration: number;
  aspectRatio: AspectRatio;
  canUndo: boolean;
  canRedo: boolean;
  onAspectRatioChange: (ratio: AspectRatio) => void;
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
  effectiveDuration,
  aspectRatio,
  canUndo,
  canRedo,
  onAspectRatioChange,
  onUndo,
  onRedo,
  onNewUpload,
  onOpenExport,
}) => {
  const savedSeconds = project ? Math.max(0, project.duration - effectiveDuration) : 0;

  return (
    <header className="h-14 shrink-0 border-b border-studio-border bg-studio-panel px-4 flex items-center justify-between gap-4 select-none">
      {/* Left: Brand & Project Info */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-400 to-teal-500 flex items-center justify-center text-zinc-950 font-bold shadow-sm">
            <Scissors className="w-4 h-4 stroke-[2.5]" />
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold tracking-tight text-white">CapCut Studio</div>
            <div className="text-[11px] text-zinc-400">Local Personal Editor</div>
          </div>
        </div>

        {project && (
          <>
            <div className="h-6 w-px bg-studio-border mx-1" />
            <div className="flex items-center gap-2 min-w-0">
              <Film className="w-4 h-4 text-zinc-400 shrink-0" />
              <span className="text-xs font-medium text-zinc-200 truncate max-w-[200px]">
                {project.filename}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-studio-elevated text-zinc-400 border border-studio-border shrink-0">
                {project.width}×{project.height} · {project.fps}fps
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-studio-elevated text-zinc-300 border border-studio-border shrink-0">
                {formatTime(project.duration)} → <strong className="text-cyan-400">{formatTime(effectiveDuration)}</strong>
              </span>
              {savedSeconds >= 0.5 && (
                <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                  -{formatTime(savedSeconds)} cut
                </span>
              )}
            </div>
          </>
        )}
      </div>

      {/* Center: Quick Aspect Ratio Switcher */}
      {project && (
        <div className="hidden lg:flex items-center gap-1 bg-studio-bg p-1 rounded-lg border border-studio-border">
          {RATIOS.map((r) => (
            <button
              key={r.value}
              onClick={() => onAspectRatioChange(r.value)}
              className={`px-2.5 py-1 text-xs rounded-md font-medium transition ${
                aspectRatio === r.value
                  ? 'bg-studio-elevated text-cyan-400 border border-cyan-500/40'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      )}

      {/* Right: Undo/Redo, New, Export */}
      <div className="flex items-center gap-2 shrink-0">
        {project && (
          <>
            <div className="flex items-center gap-1 mr-1">
              <button
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo (Cmd/Ctrl+Z)"
                className="p-2 rounded-lg text-zinc-300 hover:bg-studio-elevated disabled:opacity-30 disabled:pointer-events-none transition"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo (Cmd/Ctrl+Shift+Z)"
                className="p-2 rounded-lg text-zinc-300 hover:bg-studio-elevated disabled:opacity-30 disabled:pointer-events-none transition"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>

            <button
              onClick={onNewUpload}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border transition"
            >
              <Upload className="w-3.5 h-3.5" />
              New Video
            </button>

            <button
              onClick={onOpenExport}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-cyan-400 hover:bg-cyan-300 text-zinc-950 transition shadow-sm"
            >
              <Download className="w-3.5 h-3.5 stroke-[2.5]" />
              Export MP4
            </button>
          </>
        )}
      </div>
    </header>
  );
};
