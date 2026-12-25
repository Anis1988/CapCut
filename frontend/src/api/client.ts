import {
  AudioSettings,
  ExportedSplitResult,
  ExportVideoResult,
  HealthInfo,
  HighlightClip,
  JobProgress,
  ProjectMetadata,
  ProjectSummary,
  ReframeKeyframe,
  RemovalRegion,
  ResolutionOption,
  RetakeGroup,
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

export async function checkHealth(): Promise<HealthInfo> {
  const res = await fetch('/api/health');
  return handleJson<HealthInfo>(res);
}

// ---------------------------------------------------------------------------
// Projects & Auto-Save Persistence
// ---------------------------------------------------------------------------

export async function listProjects(): Promise<ProjectSummary[]> {
  const res = await fetch('/api/projects');
  return handleJson<ProjectSummary[]>(res);
}

export async function loadProject(
  projectId: string,
): Promise<{ meta: ProjectMetadata; state: Record<string, unknown> | null }> {
  const res = await fetch(`/api/projects/${projectId}`);
  return handleJson(res);
}

export async function saveProjectState(
  projectId: string,
  state: Record<string, unknown>,
): Promise<{ saved: boolean; updated_at: string }> {
  const res = await fetch(`/api/projects/${projectId}/state`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state }),
  });
  return handleJson(res);
}

export async function deleteProject(projectId: string): Promise<void> {
  const res = await fetch(`/api/projects/${projectId}`, { method: 'DELETE' });
  await handleJson(res);
}

export async function cleanupProjectExports(projectId: string): Promise<{ freed_bytes: number }> {
  const res = await fetch(`/api/projects/${projectId}/cleanup-exports`, { method: 'POST' });
  return handleJson(res);
}

// ---------------------------------------------------------------------------
// Upload & Media
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// SSE Live Progress Jobs + Cancellation
// ---------------------------------------------------------------------------

export async function cancelJob(jobId: string): Promise<void> {
  await fetch(`/api/jobs/${jobId}/cancel`, { method: 'POST' });
}

export function subscribeJob<T>(
  jobId: string,
  onProgress: (info: JobProgress<T>) => void,
): { promise: Promise<T>; cancel: () => Promise<void> } {
  let es: EventSource | null = null;
  let settled = false;

  const promise = new Promise<T>((resolve, reject) => {
    es = new EventSource(`/api/jobs/${jobId}/stream`);

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as JobProgress<T>;
        onProgress(data);
        if (data.status === 'completed') {
          settled = true;
          es?.close();
          resolve(data.result as T);
        } else if (data.status === 'cancelled') {
          settled = true;
          es?.close();
          reject(new Error('CANCELLED'));
        } else if (data.status === 'failed') {
          settled = true;
          es?.close();
          reject(new Error(data.error || 'Background job failed.'));
        }
      } catch {
        // Ignore transient parse glitches
      }
    };

    es.onerror = () => {
      if (settled) return;
      es?.close();
      // Fallback single status poll in case SSE disconnected right on completion
      fetch(`/api/jobs/${jobId}`)
        .then((r) => r.json())
        .then((data: JobProgress<T>) => {
          onProgress(data);
          if (data.status === 'completed') resolve(data.result as T);
          else if (data.status === 'cancelled') reject(new Error('CANCELLED'));
          else reject(new Error(data.error || 'Connection lost while tracking progress.'));
        })
        .catch(() => reject(new Error('Lost connection to backend progress stream.')));
    };
  });

  const cancel = async () => {
    try {
      await cancelJob(jobId);
    } catch {
      // Ignore cancel errors
    }
  };

  return { promise, cancel };
}

export interface TranscribeResult {
  language: string;
  language_probability: number;
  engine_used: string;
  words: WordToken[];
  silences: SilenceGap[];
  retakes: RetakeGroup[];
  subtitles: SubtitleCue[];
  filler_count: number;
  silence_count: number;
  retake_count: number;
  estimated_time_saved: number;
}

export async function startTranscribeJob(
  projectId: string,
  payload: {
    language: string | null;
    model_size: 'tiny' | 'base' | 'small' | 'medium';
    engine: 'auto' | 'mlx' | 'faster-whisper';
    filler_words: string[];
    silence_threshold_db: number;
    min_silence_duration: number;
    padding_seconds: number;
    max_words_per_cue: number;
  },
): Promise<{ job_id: string }> {
  const res = await fetch(`/api/projects/${projectId}/jobs/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function startExportJob(
  projectId: string,
  payload: {
    cut_ranges: TimeRange[];
    subtitles: SubtitleCue[];
    subtitle_style: SubtitleStyle;
    adjustments: VideoAdjustments;
    audio: AudioSettings;
    removal_regions: RemovalRegion[];
    reframe_keyframes: ReframeKeyframe[];
    resolution: ResolutionOption;
    burn_subtitles: boolean;
    output_name: string;
  },
): Promise<{ job_id: string }> {
  const res = await fetch(`/api/projects/${projectId}/jobs/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function startExportSplitsJob(
  projectId: string,
  payload: {
    parts: SplitPart[];
    apply_edits: boolean;
    cut_ranges: TimeRange[];
    subtitles: SubtitleCue[];
    subtitle_style: SubtitleStyle;
    adjustments: VideoAdjustments;
    audio: AudioSettings;
    removal_regions: RemovalRegion[];
    reframe_keyframes: ReframeKeyframe[];
    resolution: ResolutionOption;
    burn_subtitles: boolean;
    parallel_workers: number;
  },
): Promise<{ job_id: string }> {
  const res = await fetch(`/api/projects/${projectId}/jobs/export-splits`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

// ---------------------------------------------------------------------------
// Cuts, Highlights, Smart Reframe & Object Removal
// ---------------------------------------------------------------------------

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
  retakes: RetakeGroup[];
  filler_count: number;
  silence_count: number;
  retake_count: number;
  estimated_time_saved: number;
}> {
  const res = await fetch(`/api/projects/${projectId}/detect-cuts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function findHighlights(
  projectId: string,
  payload: {
    words: WordToken[];
    silences: SilenceGap[];
    target_duration: number;
    min_duration: number;
    max_duration: number;
    max_clips: number;
  },
): Promise<{ highlights: HighlightClip[] }> {
  const res = await fetch(`/api/projects/${projectId}/highlights`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function runSmartReframe(
  projectId: string,
  payload: { aspect_ratio: '16:9' | '9:16' | '1:1' | '4:5'; sample_interval?: number },
): Promise<{ keyframes: ReframeKeyframe[]; detector_used: string; face_hits: number }> {
  const res = await fetch(`/api/projects/${projectId}/smart-reframe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function previewObjectRemoval(
  projectId: string,
  payload: { timestamp: number; regions: RemovalRegion[] },
): Promise<{ preview_url: string }> {
  const res = await fetch(`/api/projects/${projectId}/preview-removal`, {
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

export type { ExportVideoResult, ExportedSplitResult };
