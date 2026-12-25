import {
  AudioSettings,
  SubtitleStyle,
  VideoAdjustments,
  VideoFxSettings,
} from '../types/editor';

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
