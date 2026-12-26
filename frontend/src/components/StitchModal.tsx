import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Plus,
  Square,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { subscribeJob } from '../api/client';
import {
  startStitchJob,
  StitchOrientation,
  StitchTransition,
} from '../api/studioExtras';
import { JobProgress, ProjectMetadata, ResolutionOption } from '../types/editor';
import { formatBytes } from '../utils/time';

interface StitchModalProps {
  open: boolean;
  initialFiles?: File[];
  onClose: () => void;
  onComplete: (meta: ProjectMetadata) => void;
}

interface ClipItem {
  id: string;
  file: File;
}

const IMAGE_EXT_RE = /\.(jpe?g|png|heic|heif|webp|gif|bmp|tiff?|avif)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm|m4v|avi|mpg|mpeg|3gp)$/i;

const TRANSITIONS: Array<{ id: StitchTransition; label: string; desc: string }> = [
  { id: 'none', label: 'Instant Cut', desc: 'Clean direct join' },
  { id: 'fade', label: 'Smooth Dissolve', desc: 'Soft crossfade' },
  { id: 'slideleft', label: 'Slide Left', desc: 'Snappy swipe' },
  { id: 'wipeleft', label: 'Wipe Reveal', desc: 'Clean sweep' },
  { id: 'circleopen', label: 'Circle Open', desc: 'Playful pop' },
];

export const StitchModal: React.FC<StitchModalProps> = ({
  open,
  initialFiles,
  onClose,
  onComplete,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<(() => Promise<void>) | null>(null);

  const [clips, setClips] = useState<ClipItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [projectName, setProjectName] = useState('Stitched_Routine');
  const [transition, setTransition] = useState<StitchTransition>('fade');
  const [transitionDuration, setTransitionDuration] = useState(0.5);
  const [orientation, setOrientation] = useState<StitchOrientation>('auto');
  const [resolution, setResolution] = useState<ResolutionOption>('source');

  const [isStitching, setIsStitching] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [jobProgress, setJobProgress] = useState<JobProgress<ProjectMetadata> | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [photoTip, setPhotoTip] = useState<string | null>(null);

  useEffect(() => {
    if (open && initialFiles && initialFiles.length > 0) {
      setClips(
        initialFiles.map((file, idx) => ({
          id: `clip_${Date.now()}_${idx}`,
          file,
        })),
      );
      setErrorMsg(null);
      setPhotoTip(null);
    }
  }, [open, initialFiles]);

  if (!open) return null;

  const appendFiles = (fileList: FileList | File[]) => {
    const all = Array.from(fileList);
    if (all.length === 0) {
      setPhotoTip(
        'macOS did not send a video file from that drag. Click the box above and choose Media → Photos → Videos, or drag clips to Desktop first.',
      );
      return;
    }

    const incoming = all.filter(
      (f) =>
        (f.type.startsWith('video/') || VIDEO_EXT_RE.test(f.name)) &&
        !f.type.startsWith('image/') &&
        !IMAGE_EXT_RE.test(f.name),
    );
    const skippedPhotos = all.filter((f) => f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name));

    if (skippedPhotos.length > 0) {
      setPhotoTip(
        `Skipped ${skippedPhotos.length} photo file(s) (${skippedPhotos[0].name}). Dragging from Apple Photos sends a .jpeg cover image — click above and pick Media → Photos → Videos, or drag the videos to Desktop first.`,
      );
    } else if (incoming.length === 0) {
      setPhotoTip(`Unsupported file (${all[0].name}). Please add MP4, MOV, MKV, or WebM video clips.`);
    } else {
      setPhotoTip(null);
    }

    if (incoming.length === 0) return;
    setClips((prev) => [
      ...prev,
      ...incoming.map((file, idx) => ({
        id: `clip_${Date.now()}_${prev.length + idx}_${Math.random().toString(36).slice(2, 5)}`,
        file,
      })),
    ]);
    setErrorMsg(null);
  };

  const moveClip = (index: number, dir: -1 | 1) => {
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= clips.length) return;
    setClips((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const removeClip = (id: string) => {
    setClips((prev) => prev.filter((c) => c.id !== id));
  };

  const handleDropReorder = (targetIdx: number) => {
    if (draggedIdx === null || draggedIdx === targetIdx) {
      setDraggedIdx(null);
      return;
    }
    setClips((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(draggedIdx, 1);
      copy.splice(targetIdx, 0, moved);
      return copy;
    });
    setDraggedIdx(null);
  };

  const handleStartStitch = async () => {
    if (clips.length < 2 || isStitching) return;
    setErrorMsg(null);
    setPhotoTip(null);
    setIsStitching(true);
    setUploadPct(0);
    setJobProgress(null);

    try {
      const { job_id } = await startStitchJob(
        {
          files: clips.map((c) => c.file),
          transition,
          transitionDuration,
          orientation,
          resolution,
          projectName: projectName.trim() || 'Stitched_Routine',
        },
        (pct) => setUploadPct(pct),
      );
      setUploadPct(100);
      const sub = subscribeJob<ProjectMetadata>(job_id, (info) => setJobProgress(info));
      cancelRef.current = sub.cancel;
      const meta = await sub.promise;
      setClips([]);
      onComplete(meta);
    } catch (err) {
      if (err instanceof Error && err.message !== 'CANCELLED') {
        setErrorMsg(err.message);
      }
    } finally {
      cancelRef.current = null;
      setIsStitching(false);
      setJobProgress(null);
    }
  };

  const totalSize = clips.reduce((acc, c) => acc + c.file.size, 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[90vh] rounded-2xl bg-studio-panel border border-studio-border shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-studio-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-cyan-400/15 border border-cyan-400/35 flex items-center justify-center text-cyan-400">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Multi-Clip Stitcher (iPhone &amp; Vlog Merger)</h2>
              <p className="text-[11px] text-zinc-400">
                Drop 2 or more clips, drag to reorder, and combine them into one seamless 10-bit timeline
              </p>
            </div>
          </div>
          <button
            onClick={() => !isStitching && onClose()}
            disabled={isStitching}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-studio-elevated disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <input
            ref={inputRef}
            type="file"
            accept="video/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) appendFiles(e.target.files);
              e.target.value = '';
            }}
          />

          {/* Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              appendFiles(e.dataTransfer.files);
            }}
            onClick={() => !isStitching && inputRef.current?.click()}
            className={`p-5 rounded-xl border-2 border-dashed text-center cursor-pointer transition ${
              dragOver
                ? 'border-cyan-400 bg-cyan-400/10'
                : 'border-studio-border bg-studio-bg hover:border-zinc-600'
            }`}
          >
            <UploadCloud className="w-7 h-7 text-cyan-400 mx-auto mb-1.5" />
            <div className="text-xs font-semibold text-white">
              Drop multiple iPhone clips here or click to add videos
            </div>
            <div className="text-[11px] text-zinc-400 mt-0.5">
              Mixes vertical/horizontal, 30/60fps, and iPhone HDR clips automatically at full quality
            </div>
          </div>

          {photoTip && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/50 flex items-start justify-between gap-2 text-[11px] text-amber-100">
              <div className="flex items-start gap-2">
                <ImageIcon className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{photoTip}</span>
              </div>
              <button
                onClick={() => setPhotoTip(null)}
                className="text-amber-300 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Ordered Clip Queue */}
          {clips.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-200">
                  Clip Order ({clips.length} clips · {formatBytes(totalSize)})
                </span>
                <button
                  onClick={() => inputRef.current?.click()}
                  disabled={isStitching}
                  className="text-[11px] text-cyan-400 hover:text-cyan-300 flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add More Clips
                </button>
              </div>
              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                {clips.map((clip, idx) => (
                  <div
                    key={clip.id}
                    draggable={!isStitching}
                    onDragStart={() => setDraggedIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => handleDropReorder(idx)}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-lg bg-studio-bg border transition ${
                      draggedIdx === idx
                        ? 'border-cyan-400 opacity-60'
                        : 'border-studio-border hover:border-zinc-600'
                    }`}
                  >
                    <span className="w-6 h-6 rounded-md bg-cyan-400/15 text-cyan-300 border border-cyan-400/35 text-[11px] font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <Film className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-zinc-100 truncate font-medium">{clip.file.name}</div>
                      <div className="text-[10px] text-zinc-500">{formatBytes(clip.file.size)}</div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        onClick={() => moveClip(idx, -1)}
                        disabled={idx === 0 || isStitching}
                        title="Move earlier"
                        className="p-1 rounded text-zinc-400 hover:text-white hover:bg-studio-elevated disabled:opacity-30"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => moveClip(idx, 1)}
                        disabled={idx === clips.length - 1 || isStitching}
                        title="Move later"
                        className="p-1 rounded text-zinc-400 hover:text-white hover:bg-studio-elevated disabled:opacity-30"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => removeClip(clip.id)}
                        disabled={isStitching}
                        title="Remove clip"
                        className="p-1 rounded text-zinc-500 hover:text-rose-400 disabled:opacity-30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Settings */}
          <div className="p-3.5 rounded-xl bg-studio-bg border border-studio-border space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">Combined Project Name</label>
                <input
                  type="text"
                  value={projectName}
                  disabled={isStitching}
                  onChange={(e) => setProjectName(e.target.value)}
                  className="w-full bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-zinc-400 block mb-1">Video Shape</label>
                  <select
                    value={orientation}
                    disabled={isStitching}
                    onChange={(e) => setOrientation(e.target.value as StitchOrientation)}
                    className="w-full bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-100"
                  >
                    <option value="auto">Auto (Clip 1)</option>
                    <option value="9:16">9:16 Vertical</option>
                    <option value="16:9">16:9 Widescreen</option>
                    <option value="1:1">1:1 Square</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-zinc-400 block mb-1">Quality Size</label>
                  <select
                    value={resolution}
                    disabled={isStitching}
                    onChange={(e) => setResolution(e.target.value as ResolutionOption)}
                    className="w-full bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-100"
                  >
                    <option value="source">Original Source</option>
                    <option value="4k">4K UHD</option>
                    <option value="1080p">1080p HD</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-zinc-400">Transition Between Clips</span>
                {transition !== 'none' && (
                  <div className="flex items-center gap-1">
                    {[0.3, 0.5, 0.8].map((sec) => (
                      <button
                        key={sec}
                        disabled={isStitching}
                        onClick={() => setTransitionDuration(sec)}
                        className={`px-2 py-0.5 rounded text-[10px] border ${
                          Math.abs(transitionDuration - sec) < 0.05
                            ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                            : 'bg-studio-panel border-studio-border text-zinc-400'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                {TRANSITIONS.map((t) => (
                  <button
                    key={t.id}
                    disabled={isStitching}
                    onClick={() => setTransition(t.id)}
                    className={`p-2 rounded-lg border text-left transition ${
                      transition === t.id
                        ? 'bg-cyan-400/15 border-cyan-400 text-cyan-200'
                        : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <div className="text-[11px] font-semibold leading-tight">{t.label}</div>
                    <div className="text-[9px] opacity-75 mt-0.5">{t.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {isStitching && (
            <div className="p-3.5 rounded-xl bg-studio-bg border border-cyan-500/35 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-cyan-300 font-medium flex items-center gap-1.5 truncate">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  {uploadPct < 100
                    ? `Sending ${clips.length} clips to local studio...`
                    : jobProgress?.stage || 'Stitching clips at 10-bit Master quality...'}
                </span>
                <span className="font-mono text-white font-semibold">
                  {uploadPct < 100 ? `${uploadPct}%` : `${Math.round(jobProgress?.progress || 10)}%`}
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-studio-panel overflow-hidden border border-studio-border">
                <div
                  style={{
                    width: `${Math.max(4, uploadPct < 100 ? uploadPct : jobProgress?.progress || 10)}%`,
                  }}
                  className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-200"
                />
              </div>
              {uploadPct >= 100 && (
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span className="truncate">{jobProgress?.message || 'Processing video frames...'}</span>
                  <button
                    onClick={() => cancelRef.current?.()}
                    className="px-2.5 py-1 rounded-md bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 flex items-center gap-1 text-[11px] font-medium"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" /> Cancel
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-studio-border flex items-center justify-between shrink-0">
          <span className="text-[11px] text-zinc-400">
            {clips.length < 2
              ? 'Add at least 2 video clips to stitch together'
              : `Ready to combine ${clips.length} clips into one editable timeline`}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              disabled={isStitching}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-studio-elevated hover:bg-zinc-800 text-zinc-300 border border-studio-border disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              onClick={handleStartStitch}
              disabled={clips.length < 2 || isStitching}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-cyan-400 hover:bg-cyan-300 disabled:opacity-45 text-zinc-950 flex items-center gap-1.5 transition"
            >
              <Layers className="w-3.5 h-3.5" />
              Stitch &amp; Open in Editor
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
