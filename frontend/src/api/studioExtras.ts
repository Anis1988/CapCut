import {
  AsrEngine,
  AudioSettings,
  ManualSegment,
  ProjectMetadata,
  ReframeKeyframe,
  RemovalRegion,
  ResolutionOption,
  SubtitleCue,
  SubtitleStyle,
  TimeRange,
  VideoAdjustments,
  VideoFxSettings,
  WhisperModelSize,
} from '../types/editor';

export interface StitchedSegmentMeta {
  id: string;
  index: number;
  label: string;
  start: number;
  end: number;
}

export type LabeledManualSegment = ManualSegment & { label?: string };
export type ProjectMetadataWithSegments = ProjectMetadata & {
  stitched_segments?: StitchedSegmentMeta[];
};

export type StylePresetCategory = 'makeup' | 'nursing' | 'custom';

export interface StylePresetVideoFxPatch {
  makeup?: Partial<VideoFxSettings['makeup']>;
  background?: Partial<VideoFxSettings['background']>;
  particles?: Partial<VideoFxSettings['particles']>;
}

export interface StylePreset {
  id: string;
  name: string;
  description: string;
  category: StylePresetCategory;
  builtIn?: boolean;
  badges?: string[];
  adjustments: Partial<VideoAdjustments>;
  subtitleStyle: Partial<SubtitleStyle>;
  audio: Partial<AudioSettings>;
  videoFx?: StylePresetVideoFxPatch;
  showSafeZone: boolean;
  updated_at?: string;
}

export interface ClipSequenceItem {
  id: string;
  source_start: number;
  source_end: number;
  kind: 'original' | 'copied' | 'moved';
  label?: string;
  ignore_cuts?: boolean;
}

export interface SpeedRampSegment {
  id: string;
  label: string;
  start: number;
  end: number;
  speed: number;
  mute_audio: boolean;
  enabled: boolean;
}

export interface ZoomCue {
  id: string;
  label: string;
  start: number;
  end: number;
  x: number;
  y: number;
  scale: number;
  ease_sec: number;
  enabled: boolean;
}

export interface VoiceoverTrack {
  id: string;
  label: string;
  filename: string;
  url: string;
  start_time: number;
  duration: number;
  volume: number;
  mute_original: boolean;
  enabled: boolean;
}

export interface WhiteBalanceSettings {
  temperature: number; // -1 (cool) .. +1 (warm)
  tint: number; // -1 (green) .. +1 (magenta)
}

export const DEFAULT_WHITE_BALANCE: WhiteBalanceSettings = {
  temperature: 0,
  tint: 0,
};

export type ProductTagPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type ProductTagTheme = 'glass' | 'rose' | 'cream' | 'dark';

export interface ProductTagOverlay {
  id: string;
  brand: string;
  product: string;
  shade: string;
  start: number;
  end: number;
  position: ProductTagPosition;
  theme: ProductTagTheme;
  enabled: boolean;
}

export type PipLayout = 'card-tr' | 'card-tl' | 'card-br' | 'card-bl' | 'split-top' | 'split-bottom';

export interface PipOverlayItem {
  id: string;
  label: string;
  filename: string;
  url: string;
  start: number;
  end: number;
  layout: PipLayout;
  scale: number;
  rounded: boolean;
  enabled: boolean;
}

export type StitchTransition =
  | 'none'
  | 'fade'
  | 'slideleft'
  | 'slideright'
  | 'wipeleft'
  | 'wiperight'
  | 'circleopen';

export type StitchOrientation = 'auto' | '9:16' | '16:9' | '1:1';
export type StitchTrimFocus = 'smart' | 'middle' | 'start' | 'end';

export type RevealMode = 'wipe_lr' | 'wipe_bounce' | 'split_lr';
export type RevealAspectRatio = '9:16' | '16:9' | '1:1' | '4:5';
export type RevealResolution = '720p' | '1080p' | '4k';

export interface BeforeAfterResult {
  filename: string;
  download_url: string;
  preview_url: string;
  size_bytes: number;
  saved_path?: string | null;
}

export const BUILT_IN_STYLE_PRESETS: StylePreset[] = [
  {
    id: 'builtin_makeup_reel',
    name: 'Makeup Reel (Vertical)',
    description:
      'Vertical 9:16 look for TikTok & Reels with subtle natural skin glow, crisp detail, rose-pop captions inside safe margins, and studio voice.',
    category: 'makeup',
    builtIn: true,
    badges: ['9:16 Vertical', 'Soft Glow', 'Safe Zone ON', '10-bit Master'],
    adjustments: {
      aspect_ratio: '9:16',
      reframe_mode: 'crop',
      export_preset: 'reels',
      preset: 'none',
      brightness: 0.02,
      contrast: 1.04,
      saturation: 1.04,
      cut_style: 'seamless',
      cut_crossfade_ms: 50,
      quality_tier: 'master',
      video_codec: 'hevc_10bit',
      audio_bitrate: '320k',
      high_precision_ai: true,
      hdr_mode: 'auto_tonemap',
      detail_enhance: true,
      auto_punch_in: false,
    },
    subtitleStyle: {
      enabled: true,
      preset: 'hormozi',
      font_size: 54,
      primary_color: '#FFFFFF',
      highlight_color: '#F472B6',
      outline_color: '#111827',
      position_y: 72,
      uppercase: false,
      max_words_per_line: 4,
      animate_pop: true,
    },
    audio: {
      denoise: true,
      denoise_strength: 0.7,
      vocal_polish: true,
      normalize: true,
      two_pass_loudnorm: true,
      target_lufs: -14,
      music_volume: 0.18,
      music_ducking: true,
    },
    videoFx: {
      makeup: {
        enabled: true,
        preset: 'studio',
        skin_smooth: 0.35,
        lip_intensity: 0.0,
        blush_intensity: 0.08,
        eye_brighten: 0.25,
      },
      background: { mode: 'none' },
      particles: { effect: 'none' },
    },
    showSafeZone: true,
  },
  {
    id: 'builtin_makeup_true_shade',
    name: 'True-Shade Close-Up (No Beauty Filter)',
    description:
      'Zero beauty tint so foundation, concealer, and eyeshadow shades stay 100% true to real life, with clean minimal captions and sharp 10-bit mastering.',
    category: 'makeup',
    builtIn: true,
    badges: ['9:16 Vertical', 'True Colors', 'Minimal Captions', '10-bit Master'],
    adjustments: {
      aspect_ratio: '9:16',
      reframe_mode: 'crop',
      export_preset: 'tiktok',
      preset: 'none',
      brightness: 0,
      contrast: 1.02,
      saturation: 1.0,
      cut_style: 'seamless',
      cut_crossfade_ms: 50,
      quality_tier: 'master',
      video_codec: 'hevc_10bit',
      audio_bitrate: '320k',
      high_precision_ai: true,
      hdr_mode: 'auto_tonemap',
      detail_enhance: true,
      auto_punch_in: false,
    },
    subtitleStyle: {
      enabled: true,
      preset: 'minimal',
      font_size: 46,
      primary_color: '#FFFFFF',
      highlight_color: '#FDE68A',
      outline_color: '#000000',
      position_y: 74,
      uppercase: false,
      max_words_per_line: 5,
      animate_pop: false,
    },
    audio: {
      denoise: true,
      denoise_strength: 0.7,
      vocal_polish: true,
      normalize: true,
      two_pass_loudnorm: true,
      target_lufs: -14,
      music_volume: 0.16,
      music_ducking: true,
    },
    videoFx: {
      makeup: { enabled: false },
      background: { mode: 'none' },
      particles: { effect: 'none' },
    },
    showSafeZone: true,
  },
  {
    id: 'builtin_nursing_vlog',
    name: 'Nursing Study Vlog (Widescreen)',
    description:
      'Clean 16:9 YouTube look with easy-to-read dark-box captions for medical terms, calm voice cleanup, and soft auto-ducked background music.',
    category: 'nursing',
    builtIn: true,
    badges: ['16:9 YouTube', 'Easy-Read Box Captions', 'Studio Voice', 'Auto-Duck Music'],
    adjustments: {
      aspect_ratio: '16:9',
      reframe_mode: 'crop',
      export_preset: 'youtube_hd',
      preset: 'warm',
      brightness: 0.01,
      contrast: 1.04,
      saturation: 1.0,
      cut_style: 'seamless',
      cut_crossfade_ms: 50,
      quality_tier: 'master',
      video_codec: 'hevc_10bit',
      audio_bitrate: '320k',
      high_precision_ai: true,
      hdr_mode: 'auto_tonemap',
      detail_enhance: true,
      auto_punch_in: false,
    },
    subtitleStyle: {
      enabled: true,
      preset: 'classic',
      font_size: 44,
      primary_color: '#FFFFFF',
      highlight_color: '#38BDF8',
      outline_color: '#000000',
      position_y: 85,
      uppercase: false,
      max_words_per_line: 7,
      animate_pop: false,
    },
    audio: {
      denoise: true,
      denoise_strength: 0.75,
      vocal_polish: true,
      normalize: true,
      two_pass_loudnorm: true,
      target_lufs: -14,
      music_volume: 0.14,
      music_ducking: true,
    },
    videoFx: {
      makeup: { enabled: false },
      background: { mode: 'none' },
      particles: { effect: 'none' },
    },
    showSafeZone: false,
  },
  {
    id: 'builtin_nclex_tip',
    name: 'NCLEX Quick Tip (Short / Reel)',
    description:
      'High-retention vertical format for study tips and pharm mnemonics with punch-in jump cuts, bold cyan karaoke captions, and clear voice.',
    category: 'nursing',
    builtIn: true,
    badges: ['9:16 Vertical', 'Punch-In Cuts', 'Bold Karaoke', 'Safe Zone ON'],
    adjustments: {
      aspect_ratio: '9:16',
      reframe_mode: 'crop',
      export_preset: 'shorts',
      preset: 'none',
      brightness: 0.01,
      contrast: 1.06,
      saturation: 1.05,
      cut_style: 'seamless',
      cut_crossfade_ms: 40,
      quality_tier: 'master',
      video_codec: 'hevc_10bit',
      audio_bitrate: '320k',
      high_precision_ai: true,
      hdr_mode: 'auto_tonemap',
      detail_enhance: true,
      auto_punch_in: true,
      punch_in_scale: 1.07,
    },
    subtitleStyle: {
      enabled: true,
      preset: 'hormozi',
      font_size: 56,
      primary_color: '#FFFFFF',
      highlight_color: '#22D3EE',
      outline_color: '#09090B',
      position_y: 72,
      uppercase: true,
      max_words_per_line: 4,
      animate_pop: true,
    },
    audio: {
      denoise: true,
      denoise_strength: 0.75,
      vocal_polish: true,
      normalize: true,
      two_pass_loudnorm: true,
      target_lufs: -14,
      music_volume: 0.16,
      music_ducking: true,
    },
    videoFx: {
      makeup: { enabled: false },
      background: { mode: 'none' },
      particles: { effect: 'none' },
    },
    showSafeZone: true,
  },
];

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) msg = String(body.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

function subtractCutsFromSpan(start: number, end: number, sortedCuts: TimeRange[]): TimeRange[] {
  const keeps: TimeRange[] = [];
  let cursor = start;
  for (const c of sortedCuts) {
    if (c.end <= start) continue;
    if (c.start >= end) break;
    const cs = Math.max(start, c.start);
    const ce = Math.min(end, c.end);
    if (cs > cursor + 0.01) {
      keeps.push({ start: cursor, end: cs });
    }
    cursor = Math.max(cursor, ce);
  }
  if (cursor < end - 0.01) {
    keeps.push({ start: cursor, end });
  }
  return keeps;
}

export function computeEffectiveDurationWithRamps(
  totalDuration: number,
  cutRanges: TimeRange[],
  globalSpeed: number,
  speedRamps: SpeedRampSegment[],
  clipSequence?: ClipSequenceItem[],
): number {
  const baseSpeed = Math.max(0.25, globalSpeed || 1);
  const sortedCuts = [...cutRanges].sort((a, b) => a.start - b.start);

  let keeps: TimeRange[] = [];
  if (clipSequence && clipSequence.length > 0) {
    for (const item of clipSequence) {
      const s = Math.max(0, Math.min(totalDuration, item.source_start));
      const e = Math.max(0, Math.min(totalDuration, item.source_end));
      if (e - s <= 0.02) continue;
      if (item.ignore_cuts || sortedCuts.length === 0) {
        keeps.push({ start: s, end: e });
      } else {
        const sub = subtractCutsFromSpan(s, e, sortedCuts);
        if (sub.length > 0) keeps.push(...sub);
        else if (item.kind === 'copied' || item.kind === 'moved') keeps.push({ start: s, end: e });
      }
    }
  } else {
    keeps = subtractCutsFromSpan(0, totalDuration, sortedCuts);
  }

  const activeRamps = speedRamps.filter((r) => r.enabled && r.end > r.start + 0.05);
  if (activeRamps.length === 0) {
    const keptTotal = keeps.reduce((acc, k) => acc + Math.max(0, k.end - k.start), 0);
    return keptTotal / baseSpeed;
  }

  let outTotal = 0;
  for (const seg of keeps) {
    const pts = new Set<number>([seg.start, seg.end]);
    for (const r of activeRamps) {
      if (r.start > seg.start && r.start < seg.end) pts.add(r.start);
      if (r.end > seg.start && r.end < seg.end) pts.add(r.end);
    }
    const ordered = Array.from(pts).sort((a, b) => a - b);
    for (let i = 0; i < ordered.length - 1; i++) {
      const a = ordered[i];
      const b = ordered[i + 1];
      const mid = (a + b) / 2;
      const hit = activeRamps.find((r) => mid >= r.start && mid <= r.end);
      const effSpeed = Math.max(0.25, Math.min(8.0, baseSpeed * (hit ? hit.speed : 1)));
      outTotal += (b - a) / effSpeed;
    }
  }
  return Math.max(0, outTotal);
}

export function evaluateZoomAtTime(
  zoomCues: ZoomCue[],
  t: number,
): { scale: number; x: number; y: number; activeCue: ZoomCue | null } {
  const active = zoomCues.find(
    (z) => z.enabled && z.end > z.start + 0.08 && z.scale > 1.02 && t >= z.start && t <= z.end,
  );
  if (!active) {
    return { scale: 1, x: 0.5, y: 0.5, activeCue: null };
  }
  const span = active.end - active.start;
  const ease = Math.max(0.05, Math.min(active.ease_sec || 0.35, span / 2.2));
  const pIn = Math.min(1, Math.max(0, (t - active.start) / ease));
  const pOut = Math.min(1, Math.max(0, (active.end - t) / ease));
  const p = Math.min(pIn, pOut);
  const eased = 0.5 - 0.5 * Math.cos(Math.PI * p);
  return {
    scale: 1 + (active.scale - 1) * eased,
    x: active.x,
    y: active.y,
    activeCue: active,
  };
}

export async function listStylePresets(): Promise<StylePreset[]> {
  const res = await fetch('/api/style-presets');
  return handleJson<StylePreset[]>(res);
}

export async function saveStylePreset(preset: {
  id?: string;
  name: string;
  description: string;
  category: StylePresetCategory;
  adjustments: Partial<VideoAdjustments>;
  subtitleStyle: Partial<SubtitleStyle>;
  audio: Partial<AudioSettings>;
  videoFx: StylePresetVideoFxPatch;
  showSafeZone: boolean;
}): Promise<StylePreset> {
  const res = await fetch('/api/style-presets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(preset),
  });
  return handleJson<StylePreset>(res);
}

export async function deleteStylePreset(presetId: string): Promise<void> {
  const res = await fetch(`/api/style-presets/${encodeURIComponent(presetId)}`, {
    method: 'DELETE',
  });
  await handleJson(res);
}

export async function saveExportToMovies(
  projectId: string,
  filename: string,
): Promise<{ saved_path: string; folder: string }> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/save-to-movies/${encodeURIComponent(filename)}`,
    { method: 'POST' },
  );
  return handleJson(res);
}

export async function revealInFinder(payload: {
  path?: string;
  project_id?: string;
  filename?: string;
}): Promise<{ revealed: boolean; path: string; folder: string }> {
  const res = await fetch('/api/system/reveal-in-finder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function uploadPipImage(
  projectId: string,
  file: File,
): Promise<{ id: string; filename: string; original_name: string; url: string; width: number; height: number }> {
  const form = new FormData();
  form.append('file', file, file.name);
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/pip-image`, {
    method: 'POST',
    body: form,
  });
  return handleJson(res);
}

export async function uploadVoiceover(
  projectId: string,
  blob: Blob,
  startTime: number,
  label: string,
): Promise<VoiceoverTrack> {
  const form = new FormData();
  const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
  form.append('file', blob, `voiceover.${ext}`);
  form.append('start_time', String(startTime));
  form.append('label', label);
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/voiceover`, {
    method: 'POST',
    body: form,
  });
  return handleJson<VoiceoverTrack>(res);
}

export async function transcribeVoiceover(
  projectId: string,
  payload: {
    filename: string;
    start_time: number;
    language: string | null;
    model_size: WhisperModelSize;
    engine: AsrEngine;
    max_words_per_cue: number;
  },
): Promise<{ language: string; engine_used: string; subtitles: SubtitleCue[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/voiceover/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function captureProjectFrame(
  projectId: string,
  timestamp: number,
  slot: 'before' | 'after',
): Promise<{ filename: string; url: string; width: number; height: number; timestamp: number }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/capture-frame`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ timestamp, slot }),
  });
  return handleJson(res);
}

export async function uploadBeforeAfterImage(
  file: File,
  slot: 'before' | 'after',
  projectId?: string | null,
): Promise<{ filename: string; url: string }> {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('slot', slot);
  if (projectId) form.append('project_id', projectId);
  const res = await fetch('/api/before-after/upload', {
    method: 'POST',
    body: form,
  });
  return handleJson(res);
}

export async function startBeforeAfterJob(
  payload: {
    before_filename: string;
    after_filename: string;
    mode: RevealMode;
    duration: number;
    fps: number;
    aspect_ratio: RevealAspectRatio;
    resolution: RevealResolution;
    before_label: string;
    after_label: string;
    show_labels: boolean;
    output_name: string;
  },
  projectId?: string | null,
): Promise<{ job_id: string }> {
  const qs = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
  const res = await fetch(`/api/before-after/jobs/render${qs}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<{ job_id: string }>(res);
}

export function startStitchJob(
  payload: {
    files: File[];
    transition: StitchTransition;
    transitionDuration: number;
    orientation: StitchOrientation;
    resolution: ResolutionOption;
    projectName: string;
    clipDuration?: number | null;
    trimFocus?: StitchTrimFocus;
    muteClips?: boolean;
  },
  onUploadProgress?: (pct: number) => void,
): Promise<{ job_id: string }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const file of payload.files) {
      form.append('files', file, file.name);
    }
    form.append('transition', payload.transition);
    form.append('transition_duration', String(payload.transitionDuration));
    form.append('orientation', payload.orientation);
    form.append('resolution', payload.resolution);
    form.append('project_name', payload.projectName);
    if (payload.clipDuration && payload.clipDuration > 0.05) {
      form.append('clip_duration', String(payload.clipDuration));
    }
    if (payload.trimFocus) {
      form.append('trim_focus', payload.trimFocus);
    }
    if (payload.muteClips) {
      form.append('mute_clips', 'true');
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/projects/jobs/stitch');

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onUploadProgress) {
        onUploadProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as { job_id: string });
        } catch {
          reject(new Error('Invalid response from stitch endpoint.'));
        }
      } else {
        let msg = `Stitch upload failed (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.detail) msg = String(parsed.detail);
        } catch {
          // ignore
        }
        reject(new Error(msg));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading clips to stitch.'));
    xhr.send(form);
  });
}

export async function startExportJobWithMotion(
  projectId: string,
  payload: {
    cut_ranges: TimeRange[];
    subtitles: SubtitleCue[];
    subtitle_style: SubtitleStyle;
    adjustments: VideoAdjustments;
    audio: AudioSettings;
    removal_regions: RemovalRegion[];
    reframe_keyframes: ReframeKeyframe[];
    video_fx: VideoFxSettings;
    speed_ramps: SpeedRampSegment[];
    zoom_cues: ZoomCue[];
    voiceover_tracks: VoiceoverTrack[];
    white_balance: WhiteBalanceSettings;
    product_tags: ProductTagOverlay[];
    pip_overlays: PipOverlayItem[];
    clip_sequence?: ClipSequenceItem[];
    resolution: ResolutionOption;
    burn_subtitles: boolean;
    output_name: string;
  },
): Promise<{ job_id: string }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/jobs/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<{ job_id: string }>(res);
}

export type { ProjectMetadata };
