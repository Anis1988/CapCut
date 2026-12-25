export interface TimeRange {
  start: number;
  end: number;
}

export interface NormPoint {
  x: number;
  y: number;
}

export type RemovalTool = 'lasso' | 'brush' | 'box';
export type RemovalMethod = 'lama' | 'inpaint' | 'blur' | 'delogo';
export type VadMode = 'silero' | 'db';
export type AsrEngine = 'auto' | 'parakeet' | 'mlx' | 'faster-whisper';
export type WhisperModelSize = 'tiny' | 'base' | 'small' | 'medium' | 'large-v3-turbo' | 'large-v3';
export type QualityTier = 'balanced' | 'high' | 'master';
export type VideoCodecOption = 'h264' | 'hevc_10bit' | 'prores';
export type AudioBitrateOption = '192k' | '256k' | '320k';
export type HdrMode = 'auto_tonemap' | 'preserve_hdr' | 'off';

export type MakeupPreset = 'custom' | 'natural' | 'soft_glam' | 'studio' | 'bold_lip';
export type BackgroundEffectMode = 'none' | 'bokeh' | 'bw_bg' | 'studio_dim' | 'neon_aura' | 'color_bg';
export type ParticleEffectType = 'none' | 'sparkles' | 'bokeh_orbs' | 'hearts' | 'confetti' | 'snow';

export type StudioEffectType =
  | 'gaussian_blur'
  | 'motion_blur'
  | 'glow'
  | 'glitch'
  | 'camera_shake'
  | 'rgb_split'
  | 'chromatic_aberration'
  | 'film_grain'
  | 'vhs'
  | 'zoom_pulse'
  | 'light_leak';

export interface StudioEffectItem {
  id: string;
  type: StudioEffectType;
  label: string;
  enabled: boolean;
  intensity: number; // 0..1
  speed: number; // 0.2..3.0
  start: number; // seconds, 0 = full clip
  end: number; // seconds, 0 or >= duration = full clip
}

export interface MakeupSettings {
  enabled: boolean;
  preset: MakeupPreset;
  skin_smooth: number;
  lip_intensity: number;
  lip_color: string;
  blush_intensity: number;
  blush_color: string;
  eye_brighten: number;
}

export interface BackgroundEffectSettings {
  mode: BackgroundEffectMode;
  blur_strength: number;
  bg_color: string;
  aura_color: string;
}

export interface ParticleEffectSettings {
  effect: ParticleEffectType;
  density: number;
  behind_person: boolean;
  seed: number;
}

export interface VideoFxSettings {
  makeup: MakeupSettings;
  background: BackgroundEffectSettings;
  particles: ParticleEffectSettings;
  studio_effects: StudioEffectItem[];
}

export interface RemovalRegion {
  id: string;
  label: string;
  tool: RemovalTool;
  points: NormPoint[];
  brush_size: number;
  start: number;
  end: number;
  method: RemovalMethod;
  track_motion: boolean;
  clean_plate: boolean;
  temporal_stabilize: boolean;
  smart_silhouette: boolean;
  anchor_time: number;
  enabled: boolean;
}

export interface WordToken {
  id: string;
  text: string;
  start: number;
  end: number;
  probability: number;
  is_filler: boolean;
  is_retake?: boolean;
  deleted: boolean;
}

export interface SilenceGap {
  id: string;
  start: number;
  end: number;
  duration: number;
  cut_start: number;
  cut_end: number;
  deleted: boolean;
}

export interface RetakeGroup {
  id: string;
  start: number;
  end: number;
  word_ids: string[];
  take_text: string;
  kept_text: string;
  similarity: number;
  reason: string;
  deleted: boolean;
}

export interface HighlightClip {
  id: string;
  rank: number;
  title: string;
  start: number;
  end: number;
  duration: number;
  score: number;
  reasons: string[];
  preview_text: string;
}

export interface ReframeKeyframe {
  t: number;
  x: number;
  y: number;
  source: 'face' | 'motion' | 'center';
}

export interface SubtitleCue {
  id: string;
  start: number;
  end: number;
  text: string;
  words: WordToken[];
}

export type SubtitlePreset = 'hormozi' | 'karaoke' | 'classic' | 'minimal' | 'neon';

export interface SubtitleStyle {
  enabled: boolean;
  preset: SubtitlePreset;
  font_name: string;
  font_size: number;
  primary_color: string;
  highlight_color: string;
  outline_color: string;
  outline_width: number;
  position_y: number;
  uppercase: boolean;
  max_words_per_line: number;
  animate_pop: boolean;
}

export type ColorPreset = 'none' | 'cinematic' | 'vibrant' | 'bw' | 'warm' | 'cool';
export type AspectRatio = 'original' | '16:9' | '9:16' | '1:1' | '4:5';
export type ReframeMode = 'crop' | 'blur' | 'fit' | 'smart';
export type ResolutionOption = 'source' | '720p' | '1080p' | '4k';
export type CutStyle = 'seamless' | 'dissolve' | 'hard';
export type ExportPresetId =
  | 'custom'
  | 'tiktok'
  | 'reels'
  | 'shorts'
  | 'youtube_hd'
  | 'youtube_4k'
  | 'square';

export interface ExportPresetConfig {
  id: ExportPresetId;
  label: string;
  badge: string;
  aspect_ratio: AspectRatio;
  resolution: ResolutionOption;
  normalize: boolean;
  target_lufs: number;
  subtitle_position_y: number;
  safe_zone: boolean;
}

export const EXPORT_PRESETS: ExportPresetConfig[] = [
  {
    id: 'tiktok',
    label: 'TikTok',
    badge: '9:16 · 1080p',
    aspect_ratio: '9:16',
    resolution: '1080p',
    normalize: true,
    target_lufs: -14,
    subtitle_position_y: 72,
    safe_zone: true,
  },
  {
    id: 'reels',
    label: 'IG Reels',
    badge: '9:16 · 1080p',
    aspect_ratio: '9:16',
    resolution: '1080p',
    normalize: true,
    target_lufs: -14,
    subtitle_position_y: 72,
    safe_zone: true,
  },
  {
    id: 'shorts',
    label: 'YT Shorts',
    badge: '9:16 · 1080p',
    aspect_ratio: '9:16',
    resolution: '1080p',
    normalize: true,
    target_lufs: -14,
    subtitle_position_y: 74,
    safe_zone: true,
  },
  {
    id: 'youtube_hd',
    label: 'YouTube HD',
    badge: '16:9 · 1080p',
    aspect_ratio: '16:9',
    resolution: '1080p',
    normalize: true,
    target_lufs: -14,
    subtitle_position_y: 84,
    safe_zone: false,
  },
  {
    id: 'youtube_4k',
    label: 'YouTube 4K',
    badge: '16:9 · 4K',
    aspect_ratio: '16:9',
    resolution: '4k',
    normalize: true,
    target_lufs: -14,
    subtitle_position_y: 84,
    safe_zone: false,
  },
  {
    id: 'square',
    label: 'Square 1:1',
    badge: '1:1 · 1080p',
    aspect_ratio: '1:1',
    resolution: '1080p',
    normalize: true,
    target_lufs: -14,
    subtitle_position_y: 80,
    safe_zone: false,
  },
];

export interface VideoAdjustments {
  brightness: number;
  contrast: number;
  saturation: number;
  preset: ColorPreset;
  speed: number;
  aspect_ratio: AspectRatio;
  reframe_mode: ReframeMode;
  fade_in: number;
  fade_out: number;
  cut_style: CutStyle;
  cut_crossfade_ms: number;
  min_keep_duration: number;
  use_hardware_encoding: boolean;
  quality_tier: QualityTier;
  video_codec: VideoCodecOption;
  audio_bitrate: AudioBitrateOption;
  high_precision_ai: boolean;
  hdr_mode: HdrMode;
  detail_enhance: boolean;
  auto_punch_in: boolean;
  punch_in_scale: number;
  export_preset: ExportPresetId;
}

export interface AudioSettings {
  volume: number;
  denoise: boolean;
  denoise_mode: 'neural' | 'studio' | 'ffmpeg';
  denoise_strength: number;
  vocal_polish: boolean;
  normalize: boolean;
  two_pass_loudnorm: boolean;
  target_lufs: number;
  music_filename: string | null;
  music_original_name?: string | null;
  music_volume: number;
  music_ducking: boolean;
}

export interface HealthInfo {
  status: string;
  ffmpeg: boolean;
  hardware_encoder: string | null;
  hevc_encoder?: string | null;
  prores_encoder?: string | null;
  videotoolbox_qscale?: boolean;
  subtitle_backend: string;
  zscale_tonemap?: boolean;
  sidechain_ducking?: boolean;
  frei0r_available?: boolean;
  mlx_whisper: boolean;
  parakeet_mlx: boolean;
  silero_vad: boolean;
  opencv: boolean;
  lama_inpainting: boolean;
  mediapipe: boolean;
  noisereduce: boolean;
  deepfilternet?: boolean;
  hf_authenticated?: boolean;
}

export interface JobProgress<T = unknown> {
  job_id: string;
  kind: string;
  status: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
  progress: number;
  stage: string;
  message: string;
  result?: T;
  error?: string | null;
}

export interface ProjectMetadata {
  project_id: string;
  filename: string;
  video_url: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  has_audio: boolean;
  size_bytes: number;
  waveform: number[];
  thumbnails: string[];
  video_codec?: string;
  audio_codec?: string;
  pix_fmt?: string;
  color_transfer?: string;
  color_primaries?: string;
  color_space?: string;
  is_hdr?: boolean;
  preview_transcoded?: boolean;
  preview_note?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ProjectSummary {
  project_id: string;
  filename: string;
  duration: number;
  width: number;
  height: number;
  thumbnail: string | null;
  disk_bytes: number;
  has_saved_state: boolean;
  updated_at: string | null;
}

export interface ManualSegment {
  id: string;
  start: number;
  end: number;
  deleted: boolean;
}

export interface SplitPart {
  id: string;
  index: number;
  title: string;
  start: number;
  end: number;
  duration: number;
  effective_duration: number;
}

export interface ExportedSplitResult {
  parts: Array<{
    part_id: string;
    title: string;
    filename: string;
    download_url: string;
    size_bytes: number;
  }>;
  zip_filename: string;
  zip_download_url: string;
}

export interface ExportVideoResult {
  filename: string;
  download_url: string;
  preview_url: string;
  size_bytes: number;
}

export type InspectorTab = 'smart-cut' | 'subtitles' | 'split' | 'fx' | 'erase' | 'adjust' | 'audio';

export const DEFAULT_FILLER_WORDS = [
  'hmm',
  'hm',
  'hein',
  'euh',
  'uh',
  'um',
  'ah',
  'er',
  'erm',
  'mm',
  'mhm',
  'ben',
  'bah',
  'like',
  'you know',
  'du coup',
];

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  enabled: true,
  preset: 'hormozi',
  font_name: 'Arial',
  font_size: 56,
  primary_color: '#FFFFFF',
  highlight_color: '#FACC15',
  outline_color: '#000000',
  outline_width: 4,
  position_y: 78,
  uppercase: true,
  max_words_per_line: 4,
  animate_pop: true,
};

export const DEFAULT_ADJUSTMENTS: VideoAdjustments = {
  brightness: 0,
  contrast: 1,
  saturation: 1,
  preset: 'none',
  speed: 1,
  aspect_ratio: 'original',
  reframe_mode: 'crop',
  fade_in: 0,
  fade_out: 0,
  cut_style: 'seamless',
  cut_crossfade_ms: 50,
  min_keep_duration: 0.25,
  use_hardware_encoding: true,
  quality_tier: 'high',
  video_codec: 'h264',
  audio_bitrate: '256k',
  high_precision_ai: false,
  hdr_mode: 'auto_tonemap',
  detail_enhance: false,
  auto_punch_in: false,
  punch_in_scale: 1.06,
  export_preset: 'custom',
};

export const DEFAULT_AUDIO: AudioSettings = {
  volume: 1,
  denoise: false,
  denoise_mode: 'studio',
  denoise_strength: 0.75,
  vocal_polish: false,
  normalize: false,
  two_pass_loudnorm: true,
  target_lufs: -16,
  music_filename: null,
  music_original_name: null,
  music_volume: 0.2,
  music_ducking: true,
};

export const DEFAULT_VIDEO_FX: VideoFxSettings = {
  makeup: {
    enabled: false,
    preset: 'natural',
    skin_smooth: 0.45,
    lip_intensity: 0.35,
    lip_color: '#C94A5A',
    blush_intensity: 0.25,
    blush_color: '#E87A86',
    eye_brighten: 0.25,
  },
  background: {
    mode: 'none',
    blur_strength: 0.6,
    bg_color: '#111827',
    aura_color: '#22D3EE',
  },
  particles: {
    effect: 'none',
    density: 0.5,
    behind_person: false,
    seed: 42,
  },
  studio_effects: [],
};
