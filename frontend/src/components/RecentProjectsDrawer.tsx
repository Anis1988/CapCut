import React from 'react';
import {
  Clock,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { ProjectSummary } from '../types/editor';
import { formatBytes, formatTime } from '../utils/time';

interface RecentProjectsDrawerProps {
  open: boolean;
  loading: boolean;
  projects: ProjectSummary[];
  activeProjectId: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onOpenProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onCleanupExports: (projectId: string) => void;
}

export const RecentProjectsDrawer: React.FC<RecentProjectsDrawerProps> = ({
  open,
  loading,
  projects,
  activeProjectId,
  onClose,
  onRefresh,
  onOpenProject,
  onDeleteProject,
  onCleanupExports,
}) => {
  if (!open) return null;

  const totalDisk = projects.reduce((acc, p) => acc + p.disk_bytes, 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-start">
      <div className="w-full max-w-md h-full bg-studio-panel border-r border-studio-border flex flex-col shadow-2xl">
        <div className="px-4 py-3.5 border-b border-studio-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-cyan-400" />
            <div>
              <div className="text-sm font-semibold text-white">Recent Projects</div>
              <div className="text-[11px] text-zinc-400">
                {projects.length} saved · {formatBytes(totalDisk)} local storage
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={onRefresh}
              title="Refresh list"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-studio-elevated"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-studio-elevated"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {loading && projects.length === 0 ? (
            <div className="py-12 flex flex-col items-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-6 h-6 text-cyan-400 animate-spin" />
              Loading saved projects...
            </div>
          ) : projects.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              No saved projects yet. Upload a video and your edits will auto-save automatically.
            </div>
          ) : (
            projects.map((p) => {
              const isActive = p.project_id === activeProjectId;
              return (
                <div
                  key={p.project_id}
                  className={`p-2.5 rounded-xl border transition ${
                    isActive
                      ? 'bg-cyan-400/10 border-cyan-400/50'
                      : 'bg-studio-bg border-studio-border hover:border-zinc-600'
                  }`}
                >
                  <div className="flex gap-3">
                    <div className="w-20 h-14 rounded-lg bg-black overflow-hidden shrink-0 border border-studio-border flex items-center justify-center">
                      {p.thumbnail ? (
                        <img src={p.thumbnail} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <FolderOpen className="w-5 h-5 text-zinc-600" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-white truncate">{p.filename}</div>
                        {p.has_saved_state && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                            Auto-Saved
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-zinc-400 mt-1">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" /> {formatTime(p.duration)}
                        </span>
                        <span>·</span>
                        <span>
                          {p.width}×{p.height}
                        </span>
                        <span>·</span>
                        <span className="flex items-center gap-1">
                          <HardDrive className="w-3 h-3" /> {formatBytes(p.disk_bytes)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 mt-2">
                        <button
                          onClick={() => onOpenProject(p.project_id)}
                          disabled={isActive}
                          className="px-2.5 py-1 rounded-md bg-cyan-400 hover:bg-cyan-300 disabled:bg-studio-elevated disabled:text-zinc-400 text-zinc-950 text-[11px] font-semibold transition"
                        >
                          {isActive ? 'Currently Open' : 'Open Project'}
                        </button>
                        <button
                          onClick={() => onCleanupExports(p.project_id)}
                          title="Delete exported MP4/ZIP files to free disk space while keeping your project"
                          className="px-2 py-1 rounded-md bg-studio-elevated hover:bg-zinc-800 text-zinc-300 border border-studio-border text-[10px]"
                        >
                          Clear Exports
                        </button>
                        <button
                          onClick={() => onDeleteProject(p.project_id)}
                          title="Delete project permanently"
                          className="ml-auto p-1 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="flex-1" onClick={onClose} />
    </div>
  );
};
