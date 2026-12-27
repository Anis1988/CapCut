import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Square,
  Trash2,
  UploadCloud,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { subscribeJob } from '../api/client';
import {
  startStitchJob,
  StitchOrientation,
  StitchTransition,
  StitchTrimFocus,
} from '../api/studioExtras';
import { JobProgress, ProjectMetadata, ResolutionOption } from '../types/editor';
import { formatBytes } from '../utils/time';

export type StitchMode = 'full' | 'montage';

interface StitchModalProps {
  open: boolean;
  initialFiles?: File[];
  initialMode?: StitchMode;
  initialClipDuration?: number;
  pendingTemplateName?: string | null;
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
  { id: 'none', label: 'Instant Cut', desc: 'Clean beat cut' },
  { id: 'fade', label: 'Smooth Dissolve', desc: 'Soft crossfade' },
  { id: 'slideleft', label: 'Slide Left', desc: 'Snappy swipe' },
  { id: 'wipeleft', label: 'Wipe Reveal', desc: 'Clean sweep' },
  { id: 'circleopen', label: 'Circle Open', desc: 'Playful pop' },
];

const FOCUS_OPTIONS: Array<{ id: StitchTrimFocus; label: string; desc: string }> = [
  { id: 'smart', label: 'Auto Best Shot', desc: 'Sharpest product frame' },
  { id: 'middle', label: 'Middle', desc: 'Center of each clip' },
  { id: 'start', label: 'Start', desc: 'First second' },
  { id: 'end', label: 'End', desc: 'Final reveal' },
];

export const StitchModal: React.FC<StitchModalProps> = ({
  open,
  initialFiles,
  initialMode = 'full',
  initialClipDuration = 1.0,
  pendingTemplateName,
  onClose,
  onComplete,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<(() => Promise<void>) | null>(null);

  const [mode, setMode] = useState<StitchMode>(initialMode);
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [projectName, setProjectName] = useState('Stitched_Routine');
  const [transition, setTransition] = useState<StitchTransition>('fade');
  const [transitionDuration, setTransitionDuration] = useState(0.5);
  const [orientation, setOrientation] = useState<StitchOrientation>('auto');
  const [resolution, setResolution] = useState<ResolutionOption>('source');

  // 1-Sec Product Montage settings
  const [clipDuration, setClipDuration] = useState<number>(1.0);
  const [trimFocus, setTrimFocus] = useState<StitchTrimFocus>('smart');
  const [muteClips, setMuteClips] = useState<boolean>(false);

  const [isStitching, setIsStitching] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [jobProgress, setJobProgress] = useState<JobProgress<ProjectMetadata> | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [photoTip, setPhotoTip] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    if (initialMode === 'montage') {
      setClipDuration(initialClipDuration || 1.0);
      setTrimFocus('smart');
      setTransition('none');
      setTransitionDuration(0.25);
      setOrientation('9:16');
      setMuteClips(true);
      setProjectName('Product_1Sec_Reel');
    } else {
      setTransition('fade');
      setTransitionDuration(0.5);
      setOrientation('auto');
      setMuteClips(false);
      setProjectName('Stitched_Routine');
    }
    setErrorMsg(null);
    setPhotoTip(null);
    if (initialFiles && initialFiles.length > 0) {
      setClips(
        initialFiles.map((file, idx) => ({
          id: `clip_${Date.now()}_${idx}`,
          file,
        })),
      );
    }
  }, [open, initialMode, initialClipDuration, initialFiles]);

  if (!open) return null;

  const switchMode = (next: StitchMode) => {
    if (isStitching || next === mode) return;
    setMode(next);
    if (next === 'montage') {
      setTransition('none');
      setTransitionDuration(0.25);
      setOrientation('9:16');
      setMuteClips(true);
      if (projectName === 'Stitched_Routine') setProjectName('Product_1Sec_Reel');
    } else {
      setTransition('fade');
      setTransitionDuration(0.5);
      setOrientation('auto');
      setMuteClips(false);
      if (projectName === 'Product_1Sec_Reel') setProjectName('Stitched_Routine');
    }
  };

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

  const isMontage = mode === 'montage';
  const estimatedMontageSec =
    clips.length > 0
      ? Math.max(
          clipDuration,
          clips.length * clipDuration -
            (transition !== 'none' ? Math.max(0, clips.length - 1) * Math.min(transitionDuration, clipDuration / 3) : 0),
        )
      : 0;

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
          transitionDuration: isMontage && transition !== 'none' ? Math.min(transitionDuration, clipDuration / 3) : transitionDuration,
          orientation,
          resolution,
          projectName: projectName.trim() || (isMontage ? 'Product_1Sec_Reel' : 'Stitched_Routine'),
          clipDuration: isMontage ? clipDuration : null,
          trimFocus: isMontage ? trimFocus : undefined,
          muteClips: isMontage ? muteClips : false,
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
      <div className="w-full max-w-2xl max-h-[92vh] rounded-2xl bg-studio-panel border border-studio-border shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-studio-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-8 h-8 rounded-lg border flex items-center justify-center ${
                isMontage
                  ? 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                  : 'bg-cyan-400/15 border-cyan-400/35 text-cyan-400'
              }`}
            >
              {isMontage ? <Zap className="w-4 h-4" /> : <Layers className="w-4 h-4" />}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                {isMontage ? '1-Sec Auto Product Montage' : 'Multi-Clip Stitcher (Combine Full Clips)'}
              </h2>
              <p className="text-[11px] text-zinc-400">
                {isMontage
                  ? `Automatically picks the clearest ${clipDuration}s product shot from every clip (3s, 5s, etc.)`
                  : 'Drop 2 or more clips, drag to reorder, and combine them into one seamless 10-bit timeline'}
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
          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-studio-bg border border-studio-border">
            <button
              onClick={() => switchMode('montage')}
              disabled={isStitching}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                isMontage
                  ? 'bg-amber-400 text-zinc-950 shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              1-Sec Product Video
            </button>
            <button
              onClick={() => switchMode('full')}
              disabled={isStitching}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                !isMontage
                  ? 'bg-cyan-400 text-zinc-950 shadow'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Full Multi-Clip Stitch
            </button>
          </div>

          {pendingTemplateName && (
            <div className="px-3 py-2 rounded-xl bg-fuchsia-500/15 border border-fuchsia-400/40 flex items-center gap-2 text-[11px] text-fuchsia-200">
              <Sparkles className="w-3.5 h-3.5 text-fuchsia-300 shrink-0" />
              <span>
                CapCut Template queued: <strong>{pendingTemplateName}</strong> — applies automatically once stitched!
              </span>
            </div>
          )}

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
                ? isMontage
                  ? 'border-amber-400 bg-amber-400/10'
                  : 'border-cyan-400 bg-cyan-400/10'
                : 'border-studio-border bg-studio-bg hover:border-zinc-600'
            }`}
          >
            <UploadCloud
              className={`w-7 h-7 mx-auto mb-1.5 ${isMontage ? 'text-amber-400' : 'text-cyan-400'}`}
            />
            <div className="text-xs font-semibold text-white">
              {isMontage
                ? 'Drop all your product clips here (e.g. 10 clips → 10s video)'
                : 'Drop multiple iPhone clips here or click to add videos'}
            </div>
            <div className="text-[11px] text-zinc-400 mt-0.5">
              {isMontage
                ? `Each 3s–5s clip is automatically trimmed to its sharpest ${clipDuration}s moment`
                : 'Mixes vertical/horizontal, 30/60fps, and iPhone HDR clips automatically at full quality'}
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

          {/* 1-Sec Montage Controls */}
          {isMontage && (
            <div className="p-3.5 rounded-xl bg-amber-500/5 border border-amber-400/35 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-amber-200 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                  Duration Per Clip
                </span>
                {clips.length >= 2 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/50 text-amber-200 font-mono text-[11px] font-semibold">
                    {clips.length} clips × {clipDuration}s = {estimatedMontageSec.toFixed(1)}s video
                  </span>
                )}
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {[0.5, 1.0, 1.5, 2.0].map((sec) => (
                  <button
                    key={sec}
                    disabled={isStitching}
                    onClick={() => setClipDuration(sec)}
                    className={`py-1.5 rounded-lg border text-xs font-semibold transition ${
                      Math.abs(clipDuration - sec) < 0.05
                        ? 'bg-amber-400 text-zinc-950 border-amber-300'
                        : 'bg-studio-panel border-studio-border text-zinc-300 hover:text-white'
                    }`}
                  >
                    {sec}s {sec === 1.0 ? '(Best)' : ''}
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] text-zinc-400">Which {clipDuration}s Moment to Pick From Each Clip</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {FOCUS_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      disabled={isStitching}
                      onClick={() => setTrimFocus(opt.id)}
                      className={`p-2 rounded-lg border text-left transition ${
                        trimFocus === opt.id
                          ? 'bg-amber-400/15 border-amber-400 text-amber-200'
                          : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <div className="text-[11px] font-semibold leading-tight">{opt.label}</div>
                      <div className="text-[9px] opacity-75 mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 pt-1 border-t border-amber-400/20 cursor-pointer">
                <div className="flex items-center gap-2">
                  {muteClips ? (
                    <VolumeX className="w-3.5 h-3.5 text-amber-300" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5 text-zinc-400" />
                  )}
                  <div>
                    <div className="text-[11px] font-medium text-zinc-200">
                      Mute original clip background noise
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      Clean silent bed so you can drop in trending music or voiceover in Audio tab
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={muteClips}
                  disabled={isStitching}
                  onChange={(e) => setMuteClips(e.target.checked)}
                  className="accent-amber-400 w-4 h-4"
                />
              </label>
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
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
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
                    <span
                      className={`w-6 h-6 rounded-md border text-[11px] font-bold flex items-center justify-center shrink-0 ${
                        isMontage
                          ? 'bg-amber-400/15 text-amber-300 border-amber-400/35'
                          : 'bg-cyan-400/15 text-cyan-300 border-cyan-400/35'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <Film className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-zinc-100 truncate font-medium">{clip.file.name}</div>
                      <div className="text-[10px] text-zinc-500">
                        {formatBytes(clip.file.size)}
                        {isMontage ? ` · auto → ${clipDuration}s` : ''}
                      </div>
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

          {/* Output & Transition Settings */}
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
                    <option value="9:16">9:16 Vertical</option>
                    <option value="auto">Auto (Clip 1)</option>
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
                    {(isMontage ? [0.15, 0.25, 0.3] : [0.3, 0.5, 0.8]).map((sec) => (
                      <button
                        key={sec}
                        disabled={isStitching}
                        onClick={() => setTransitionDuration(sec)}
                        className={`px-2 py-0.5 rounded text-[10px] border ${
                          Math.abs(transitionDuration - sec) < 0.04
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
                    : jobProgress?.stage || 'Building 10-bit Master video...'}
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
                  className="h-full bg-gradient-to-r from-amber-400 via-cyan-400 to-emerald-400 transition-all duration-200"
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
              ? 'Add at least 2 video clips to continue'
              : isMontage
              ? `Ready: ${clips.length} clips → ${estimatedMontageSec.toFixed(1)}s product reel`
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
              className={`px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-45 text-zinc-950 flex items-center gap-1.5 transition ${
                isMontage
                  ? 'bg-amber-400 hover:bg-amber-300'
                  : 'bg-cyan-400 hover:bg-cyan-300'
              }`}
            >
              {isMontage ? <Zap className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
              {isMontage
                ? `Build ${estimatedMontageSec > 0 ? `${estimatedMontageSec.toFixed(0)}s` : '1-Sec'} Reel`
                : 'Stitch & Open in Editor'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
