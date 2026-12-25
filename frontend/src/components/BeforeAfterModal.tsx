import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  SplitSquareHorizontal,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { subscribeJob } from '../api/client';
import {
  BeforeAfterResult,
  captureProjectFrame,
  RevealAspectRatio,
  RevealMode,
  RevealResolution,
  revealInFinder,
  startBeforeAfterJob,
  uploadBeforeAfterImage,
} from '../api/studioExtras';
import { JobProgress, ProjectMetadata } from '../types/editor';
import { formatBytes, formatTime } from '../utils/time';

interface BeforeAfterModalProps {
  open: boolean;
  project: ProjectMetadata | null;
  currentTime: number;
  onClose: () => void;
}

interface FrameSlot {
  filename: string;
  url: string;
  note: string;
}

const MODES: Array<{ id: RevealMode; label: string; desc: string }> = [
  { id: 'wipe_lr', label: 'Slider Wipe', desc: 'Smooth left-to-right reveal' },
  { id: 'wipe_bounce', label: 'Back & Forth', desc: 'Sweeps After ↔ Before' },
  { id: 'split_lr', label: 'Side-by-Side', desc: '50/50 split comparison' },
];

export const BeforeAfterModal: React.FC<BeforeAfterModalProps> = ({
  open,
  project,
  currentTime,
  onClose,
}) => {
  const beforeInputRef = useRef<HTMLInputElement>(null);
  const afterInputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<(() => Promise<void>) | null>(null);

  const [beforeSlot, setBeforeSlot] = useState<FrameSlot | null>(null);
  const [afterSlot, setAfterSlot] = useState<FrameSlot | null>(null);
  const [capturingSlot, setCapturingSlot] = useState<'before' | 'after' | null>(null);

  const [mode, setMode] = useState<RevealMode>('wipe_lr');
  const [aspectRatio, setAspectRatio] = useState<RevealAspectRatio>('9:16');
  const [resolution, setResolution] = useState<RevealResolution>('1080p');
  const [duration, setDuration] = useState(4);
  const [beforeLabel, setBeforeLabel] = useState('BEFORE');
  const [afterLabel, setAfterLabel] = useState('AFTER');
  const [showLabels, setShowLabels] = useState(true);
  const [outputName, setOutputName] = useState('makeup_before_after');

  const [sliderPct, setSliderPct] = useState(50);
  const [previewPlaying, setPreviewPlaying] = useState(false);

  const [isRendering, setIsRendering] = useState(false);
  const [progress, setProgress] = useState<JobProgress<BeforeAfterResult> | null>(null);
  const [result, setResult] = useState<BeforeAfterResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [revealingFinder, setRevealingFinder] = useState(false);

  // Animate live slider preview when previewPlaying is ON
  useEffect(() => {
    if (!previewPlaying || !open) return;
    let raf = 0;
    const startMs = performance.now();
    const durMs = Math.max(1500, duration * 1000);

    const tick = (now: number) => {
      const u = ((now - startMs) % durMs) / durMs;
      if (mode === 'split_lr') {
        setSliderPct(50);
      } else if (mode === 'wipe_bounce') {
        if (u < 0.12) setSliderPct(12);
        else if (u < 0.5) {
          const p = (u - 0.12) / 0.38;
          setSliderPct(12 + 78 * (0.5 - 0.5 * Math.cos(Math.PI * p)));
        } else if (u < 0.85) {
          const p = (u - 0.5) / 0.35;
          setSliderPct(90 - 78 * (0.5 - 0.5 * Math.cos(Math.PI * p)));
        } else {
          const p = (u - 0.85) / 0.15;
          setSliderPct(12 + 78 * (0.5 - 0.5 * Math.cos(Math.PI * p)));
        }
      } else {
        if (u < 0.12) setSliderPct(0);
        else if (u > 0.86) setSliderPct(100);
        else {
          const p = (u - 0.12) / 0.74;
          setSliderPct(100 * (0.5 - 0.5 * Math.cos(Math.PI * p)));
        }
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [previewPlaying, open, mode, duration]);

  if (!open) return null;

  const handleCapture = async (slot: 'before' | 'after') => {
    if (!project || capturingSlot) return;
    setErrorMsg(null);
    setCapturingSlot(slot);
    try {
      const res = await captureProjectFrame(project.project_id, currentTime, slot);
      const item: FrameSlot = {
        filename: res.filename,
        url: res.url,
        note: `Captured at ${formatTime(res.timestamp, true)}`,
      };
      if (slot === 'before') setBeforeSlot(item);
      else setAfterSlot(item);
      setResult(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not capture video frame.');
    } finally {
      setCapturingSlot(null);
    }
  };

  const handleUploadSlot = async (file: File, slot: 'before' | 'after') => {
    setErrorMsg(null);
    setCapturingSlot(slot);
    try {
      const res = await uploadBeforeAfterImage(file, slot, project?.project_id || null);
      const item: FrameSlot = {
        filename: res.filename,
        url: res.url,
        note: file.name,
      };
      if (slot === 'before') setBeforeSlot(item);
      else setAfterSlot(item);
      setResult(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not upload photo.');
    } finally {
      setCapturingSlot(null);
    }
  };

  const handleRender = async () => {
    if (!beforeSlot || !afterSlot || isRendering) return;
    setErrorMsg(null);
    setIsRendering(true);
    setProgress(null);
    setPreviewPlaying(false);
    try {
      const { job_id } = await startBeforeAfterJob(
        {
          before_filename: beforeSlot.filename,
          after_filename: afterSlot.filename,
          mode,
          duration,
          fps: 30,
          aspect_ratio: aspectRatio,
          resolution,
          before_label: beforeLabel,
          after_label: afterLabel,
          show_labels: showLabels,
          output_name: outputName.trim() || 'before_after_reveal',
        },
        project?.project_id || null,
      );
      const sub = subscribeJob<BeforeAfterResult>(job_id, (info) => setProgress(info));
      cancelRef.current = sub.cancel;
      const res = await sub.promise;
      setResult(res);
    } catch (err) {
      if (err instanceof Error && err.message !== 'CANCELLED') {
        setErrorMsg(err.message);
      }
    } finally {
      cancelRef.current = null;
      setIsRendering(false);
      setProgress(null);
    }
  };

  const handleRevealFinder = async () => {
    if (!result || revealingFinder) return;
    setRevealingFinder(true);
    try {
      await revealInFinder({
        path: result.saved_path || undefined,
        project_id: project?.project_id,
        filename: result.filename,
      });
    } catch {
      // ignore
    } finally {
      setRevealingFinder(false);
    }
  };

  const previewAspectClass =
    aspectRatio === '9:16'
      ? 'aspect-[9/16] max-h-[340px]'
      : aspectRatio === '16:9'
      ? 'aspect-video max-h-[260px]'
      : aspectRatio === '4:5'
      ? 'aspect-[4/5] max-h-[320px]'
      : 'aspect-square max-h-[300px]';

  const effectiveSplitPct = mode === 'split_lr' ? 50 : sliderPct;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[92vh] rounded-2xl bg-studio-panel border border-studio-border shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-studio-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-fuchsia-500/15 border border-fuchsia-500/35 flex items-center justify-center text-fuchsia-300">
              <SplitSquareHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Before &amp; After Wipe / Split Reveal</h2>
              <p className="text-[11px] text-zinc-400">
                Capture bare-face &amp; final-glam frames from your video (or upload 2 photos) to create a smooth reveal clip
              </p>
            </div>
          </div>
          <button
            onClick={() => !isRendering && onClose()}
            disabled={isRendering}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-studio-elevated disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <input
          ref={beforeInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleUploadSlot(f, 'before');
            e.target.value = '';
          }}
        />
        <input
          ref={afterInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleUploadSlot(f, 'after');
            e.target.value = '';
          }}
        />

        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Left: Pick Before & After + Live Interactive Slider Preview */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              {/* Before Card */}
              <div className="p-2.5 rounded-xl bg-studio-bg border border-studio-border space-y-2">
                <div className="text-[11px] font-semibold text-zinc-200 flex items-center justify-between">
                  <span>1. Before</span>
                  {beforeSlot && <span className="text-[9px] text-emerald-400">Ready</span>}
                </div>
                <div className="h-24 rounded-lg bg-black border border-studio-border overflow-hidden flex items-center justify-center">
                  {beforeSlot ? (
                    <img src={beforeSlot.url} alt="Before" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-[10px] text-zinc-600 px-2 text-center">No Before frame yet</span>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  {project && (
                    <button
                      onClick={() => handleCapture('before')}
                      disabled={capturingSlot !== null}
                      className="w-full py-1.5 rounded-md bg-cyan-400/15 hover:bg-cyan-400/25 text-cyan-200 border border-cyan-400/40 text-[10px] font-semibold flex items-center justify-center gap-1"
                    >
                      {capturingSlot === 'before' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Camera className="w-3 h-3" />
                      )}
                      Capture at {formatTime(currentTime)}
                    </button>
                  )}
                  <button
                    onClick={() => beforeInputRef.current?.click()}
                    disabled={capturingSlot !== null}
                    className="w-full py-1 rounded-md bg-studio-panel hover:bg-studio-elevated text-zinc-300 border border-studio-border text-[10px] flex items-center justify-center gap-1"
                  >
                    <Upload className="w-3 h-3" /> Upload Photo
                  </button>
                </div>
              </div>

              {/* After Card */}
              <div className="p-2.5 rounded-xl bg-studio-bg border border-studio-border space-y-2">
                <div className="text-[11px] font-semibold text-zinc-200 flex items-center justify-between">
                  <span>2. After</span>
                  {afterSlot && <span className="text-[9px] text-emerald-400">Ready</span>}
                </div>
                <div className="h-24 rounded-lg bg-black border border-studio-border overflow-hidden flex items-center justify-center">
                  {afterSlot ? (
                    <img src={afterSlot.url} alt="After" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-[10px] text-zinc-600 px-2 text-center">No After frame yet</span>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  {project && (
                    <button
                      onClick={() => handleCapture('after')}
                      disabled={capturingSlot !== null}
                      className="w-full py-1.5 rounded-md bg-fuchsia-400/15 hover:bg-fuchsia-400/25 text-fuchsia-200 border border-fuchsia-400/40 text-[10px] font-semibold flex items-center justify-center gap-1"
                    >
                      {capturingSlot === 'after' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Camera className="w-3 h-3" />
                      )}
                      Capture at {formatTime(currentTime)}
                    </button>
                  )}
                  <button
                    onClick={() => afterInputRef.current?.click()}
                    disabled={capturingSlot !== null}
                    className="w-full py-1 rounded-md bg-studio-panel hover:bg-studio-elevated text-zinc-300 border border-studio-border text-[10px] flex items-center justify-center gap-1"
                  >
                    <Upload className="w-3 h-3" /> Upload Photo
                  </button>
                </div>
              </div>
            </div>

            {/* Live Interactive Preview Stage */}
            <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-zinc-200">Live Reveal Preview</span>
                {beforeSlot && afterSlot && mode !== 'split_lr' && (
                  <button
                    onClick={() => setPreviewPlaying((v) => !v)}
                    className="px-2 py-0.5 rounded-md bg-fuchsia-500/20 hover:bg-fuchsia-500/30 text-fuchsia-200 border border-fuchsia-400/40 text-[10px] font-semibold flex items-center gap-1"
                  >
                    {previewPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 fill-current" />}
                    {previewPlaying ? 'Pause' : 'Play Wipe'}
                  </button>
                )}
              </div>

              <div className="flex justify-center">
                <div
                  className={`relative w-full ${previewAspectClass} rounded-xl bg-black border border-studio-border overflow-hidden select-none`}
                >
                  {beforeSlot && afterSlot ? (
                    <>
                      {/* Base image */}
                      <img
                        src={mode === 'split_lr' ? afterSlot.url : beforeSlot.url}
                        alt="Base"
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                      {/* Revealed clipped image */}
                      <img
                        src={mode === 'split_lr' ? beforeSlot.url : afterSlot.url}
                        alt="Reveal"
                        style={{
                          clipPath: `inset(0 ${Math.max(0, 100 - effectiveSplitPct)}% 0 0)`,
                        }}
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                      {/* Divider line + handle */}
                      {effectiveSplitPct > 1 && effectiveSplitPct < 99 && (
                        <div
                          style={{ left: `${effectiveSplitPct}%` }}
                          className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_10px_rgba(34,211,238,0.9)] -translate-x-1/2 pointer-events-none"
                        >
                          {mode !== 'split_lr' && (
                            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-zinc-950/90 border-2 border-white flex items-center justify-center text-[10px] text-cyan-300 font-bold shadow">
                              ↔
                            </div>
                          )}
                        </div>
                      )}
                      {showLabels && (
                        <>
                          <span className="absolute top-3 left-3 px-2 py-0.5 rounded-full bg-black/75 border border-white/40 text-[10px] font-bold text-white">
                            {mode === 'split_lr' ? beforeLabel : afterLabel}
                          </span>
                          <span className="absolute top-3 right-3 px-2 py-0.5 rounded-full bg-black/75 border border-white/40 text-[10px] font-bold text-white">
                            {mode === 'split_lr' ? afterLabel : beforeLabel}
                          </span>
                        </>
                      )}
                    </>
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[11px] text-zinc-500 px-4 text-center">
                      Capture or upload both Before and After frames to preview your reveal
                    </div>
                  )}
                </div>
              </div>

              {beforeSlot && afterSlot && mode !== 'split_lr' && (
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={sliderPct}
                  onChange={(e) => {
                    setPreviewPlaying(false);
                    setSliderPct(parseFloat(e.target.value));
                  }}
                  className="w-full h-1.5"
                />
              )}
            </div>
          </div>

          {/* Right: Settings, Render Progress & Finder Output */}
          <div className="space-y-3.5 text-xs">
            <div className="p-3.5 rounded-xl bg-studio-bg border border-studio-border space-y-3">
              <div>
                <div className="text-[11px] text-zinc-400 mb-1.5">Reveal Animation Style</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {MODES.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => setMode(m.id)}
                      className={`p-2 rounded-lg border text-left transition ${
                        mode === m.id
                          ? 'bg-fuchsia-500/15 border-fuchsia-400 text-fuchsia-200'
                          : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <div className="text-[11px] font-semibold">{m.label}</div>
                      <div className="text-[9px] opacity-75 leading-tight mt-0.5">{m.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] text-zinc-400 block mb-1">Video Shape</label>
                  <select
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value as RevealAspectRatio)}
                    className="w-full bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-100"
                  >
                    <option value="9:16">9:16 TikTok / Reels</option>
                    <option value="16:9">16:9 YouTube</option>
                    <option value="4:5">4:5 Instagram</option>
                    <option value="1:1">1:1 Square</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-zinc-400 block mb-1">Resolution</label>
                  <select
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value as RevealResolution)}
                    className="w-full bg-studio-panel border border-studio-border rounded-lg px-2 py-1.5 text-xs text-zinc-100"
                  >
                    <option value="1080p">1080p Full HD</option>
                    <option value="4k">4K UHD (Master)</option>
                    <option value="720p">720p Fast</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[11px] text-zinc-400 mb-1">
                  <span>Clip Duration</span>
                  <span className="font-mono text-cyan-300">{duration}s</span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[3, 4, 5, 6].map((sec) => (
                    <button
                      key={sec}
                      onClick={() => setDuration(sec)}
                      className={`py-1 rounded-md border text-[11px] font-medium ${
                        duration === sec
                          ? 'bg-cyan-400/15 border-cyan-400 text-cyan-200'
                          : 'bg-studio-panel border-studio-border text-zinc-400'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 pt-1 border-t border-studio-border">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-[11px] text-zinc-300">Show Before / After Labels</span>
                  <input
                    type="checkbox"
                    checked={showLabels}
                    onChange={(e) => setShowLabels(e.target.checked)}
                    className="accent-fuchsia-400"
                  />
                </label>
                {showLabels && (
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={beforeLabel}
                      onChange={(e) => setBeforeLabel(e.target.value)}
                      placeholder="BEFORE"
                      className="bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                    />
                    <input
                      type="text"
                      value={afterLabel}
                      onChange={(e) => setAfterLabel(e.target.value)}
                      placeholder="AFTER"
                      className="bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">Output Filename</label>
                <input
                  type="text"
                  value={outputName}
                  onChange={(e) => setOutputName(e.target.value)}
                  className="w-full bg-studio-panel border border-studio-border rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}

            {isRendering && (
              <div className="p-3.5 rounded-xl bg-studio-bg border border-fuchsia-500/35 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-fuchsia-300 font-medium flex items-center gap-1.5 truncate">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    {progress?.stage || 'Rendering Before & After...'}
                  </span>
                  <span className="font-mono text-white font-semibold">
                    {Math.round(progress?.progress || 5)}%
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-studio-panel overflow-hidden border border-studio-border">
                  <div
                    style={{ width: `${Math.max(4, progress?.progress || 5)}%` }}
                    className="h-full bg-gradient-to-r from-fuchsia-400 to-cyan-400 transition-all duration-200"
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span className="truncate">{progress?.message || 'Compositing frames...'}</span>
                  <button
                    onClick={() => cancelRef.current?.()}
                    className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center gap-1 text-[10px]"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" /> Cancel
                  </button>
                </div>
              </div>
            )}

            {result && !isRendering && (
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Reveal Ready ({formatBytes(result.size_bytes)})
                  </div>
                </div>
                <video
                  src={result.preview_url}
                  controls
                  loop
                  playsInline
                  className="w-full max-h-44 rounded-lg bg-black border border-studio-border"
                />
                <div className="text-[10px] text-emerald-200/80">
                  Saved to <strong>Movies / CapCut Studio / {result.filename}</strong>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleRevealFinder}
                    disabled={revealingFinder}
                    className="flex-1 py-1.5 rounded-lg bg-studio-panel hover:bg-studio-elevated text-emerald-200 border border-emerald-400/50 text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <FolderOpen className="w-3.5 h-3.5" /> Show in Finder
                  </button>
                  <a
                    href={result.download_url}
                    download={result.filename}
                    className="flex-1 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-zinc-950 text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Download MP4
                  </a>
                </div>
              </div>
            )}

            <button
              onClick={handleRender}
              disabled={!beforeSlot || !afterSlot || isRendering}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-fuchsia-400 to-cyan-400 hover:opacity-95 disabled:opacity-45 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-2 shadow transition"
            >
              <SplitSquareHorizontal className="w-4 h-4" />
              Render Before &amp; After Clip (10-bit Master)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
