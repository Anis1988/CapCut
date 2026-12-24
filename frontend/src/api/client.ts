import {
  AudioSettings,
  ExportedSplitResult,
  ExportVideoResult,
  ProjectMetadata,
  ResolutionOption,
  SilenceGap,
  SplitPart,
  SubtitleCue,
  SubtitleStyle,
  TimeRange,
  VideoAdjustments,
  WordToken,
} from '../types/editor';

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      msg = data.detail || msg;
    } catch {
      const text = await res.text();
      if (text) msg = text;
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export async function checkHealth(): Promise<{ status: string; ffmpeg: boolean }> {
  const res = await fetch('/api/health');
  return handleJson(res);
}

export function uploadVideo(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<ProjectMetadata> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/projects/upload');

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as ProjectMetadata);
        } catch {
          reject(new Error('Invalid server response while uploading video.'));
        }
      } else {
        let msg = `Upload failed (${xhr.status})`;
        try {
          const data = JSON.parse(xhr.responseText);
          if (data.detail) msg = data.detail;
        } catch {
          if (xhr.responseText) msg = xhr.responseText;
        }
        reject(new Error(msg));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Could not reach backend server at http://localhost:8000. Make sure ./start.sh is running.'));
    };

    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

export async function rebuildPreview(projectId: string): Promise<ProjectMetadata> {
  const res = await fetch(`/api/projects/${projectId}/rebuild-preview`, { method: 'POST' });
  return handleJson<ProjectMetadata>(res);
}

export async function uploadMusic(
  projectId: string,
  file: File,
): Promise<{ music_filename: string; original_name: string; music_url: string }> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`/api/projects/${projectId}/music`, { method: 'POST', body: form });
  return handleJson(res);
}

export async function transcribeProject(
  projectId: string,
  payload: {
    language: string | null;
    model_size: 'tiny' | 'base' | 'small' | 'medium';
    filler_words: string[];
    silence_threshold_db: number;
    min_silence_duration: number;
    padding_seconds: number;
    max_words_per_cue: number;
  },
): Promise<{
  language: string;
  language_probability: number;
  words: WordToken[];
  silences: SilenceGap[];
  subtitles: SubtitleCue[];
  filler_count: number;
  silence_count: number;
  estimated_time_saved: number;
}> {
  const res = await fetch(`/api/projects/${projectId}/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function detectCuts(
  projectId: string,
  payload: {
    words: WordToken[];
    filler_words: string[];
    silence_threshold_db: number;
    min_silence_duration: number;
    padding_seconds: number;
  },
): Promise<{
  words: WordToken[];
  silences: SilenceGap[];
  filler_count: number;
  silence_count: number;
  estimated_time_saved: number;
}> {
  const res = await fetch(`/api/projects/${projectId}/detect-cuts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function generateSplitPlan(
  projectId: string,
  payload: {
    mode: 'duration' | 'parts';
    target_duration: number;
    num_parts: number;
    smart_snap: boolean;
    snap_window: number;
    cut_ranges: TimeRange[];
    words: WordToken[];
    silences: SilenceGap[];
  },
): Promise<{ parts: SplitPart[]; total_effective_duration: number }> {
  const res = await fetch(`/api/projects/${projectId}/split-plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function downloadSubtitles(
  projectId: string,
  payload: {
    format: 'srt' | 'vtt';
    cut_ranges: TimeRange[];
    subtitles: SubtitleCue[];
    speed: number;
  },
): Promise<void> {
  const res = await fetch(`/api/projects/${projectId}/export-subtitles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Failed to export subtitles.');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `subtitles.${payload.format}`;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportVideo(
  projectId: string,
  payload: {
    cut_ranges: TimeRange[];
    subtitles: SubtitleCue[];
    subtitle_style: SubtitleStyle;
    adjustments: VideoAdjustments;
    audio: AudioSettings;
    resolution: ResolutionOption;
    burn_subtitles: boolean;
    output_name: string;
  },
): Promise<ExportVideoResult> {
  const res = await fetch(`/api/projects/${projectId}/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<ExportVideoResult>(res);
}

export async function exportSplits(
  projectId: string,
  payload: {
    parts: SplitPart[];
    apply_edits: boolean;
    cut_ranges: TimeRange[];
    subtitles: SubtitleCue[];
    subtitle_style: SubtitleStyle;
    adjustments: VideoAdjustments;
    audio: AudioSettings;
    resolution: ResolutionOption;
    burn_subtitles: boolean;
  },
): Promise<ExportedSplitResult> {
  const res = await fetch(`/api/projects/${projectId}/export-splits`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<ExportedSplitResult>(res);
}
