export interface TimeRange {
  start: number;
  end: number;
}

export interface WordToken {
  id: string;
  text: string;
  start: number;
  end: number;
  probability: number;
  is_filler: boolean;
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
}

export type ColorPreset = 'none' | 'cinematic' | 'vibrant' | 'bw' | 'warm' | 'cool';
export type AspectRatio = 'original' | '16:9' | '9:16' | '1:1' | '4:5';
export type ReframeMode = 'crop' | 'blur' | 'fit';
export type ResolutionOption = 'source' | '720p' | '1080p' | '4k';
export type CutStyle = 'seamless' | 'dissolve' | 'hard';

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
}

export interface AudioSettings {
  volume: number;
  denoise: boolean;
  normalize: boolean;
  music_filename: string | null;
  music_original_name?: string | null;
  music_volume: number;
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
  preview_transcoded?: boolean;
  preview_note?: string | null;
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

export type InspectorTab = 'smart-cut' | 'subtitles' | 'split' | 'adjust' | 'audio';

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
};

export const DEFAULT_AUDIO: AudioSettings = {
  volume: 1,
  denoise: false,
  normalize: false,
  music_filename: null,
  music_original_name: null,
  music_volume: 0.2,
};
