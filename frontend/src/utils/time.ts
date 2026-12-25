import { ManualSegment, SilenceGap, SubtitleCue, TimeRange, WordToken } from '../types/editor';

export function formatTime(seconds: number, showMs = false): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return showMs ? `${base}.${tenths}` : base;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function mergeCutRanges(ranges: TimeRange[], minGap = 0.04): TimeRange[] {
  const valid = ranges
    .filter((r) => r.end > r.start + 0.01)
    .sort((a, b) => a.start - b.start);
  if (valid.length === 0) return [];
  const merged: TimeRange[] = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i++) {
    const curr = valid[i];
    const last = merged[merged.length - 1];
    if (curr.start <= last.end + minGap) {
      last.end = Math.max(last.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

export function collectAllCutRanges(
  words: WordToken[],
  silences: SilenceGap[],
  manualSegments: ManualSegment[],
  minKeepDuration = 0.25,
): TimeRange[] {
  const ranges: TimeRange[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w.deleted || w.end <= w.start) continue;

    // Speech-safe margin: avoid clipping the adjacent kept word's first/last consonant
    let cStart = w.start;
    let cEnd = w.end;
    const prevWord = i > 0 ? words[i - 1] : null;
    const nextWord = i < words.length - 1 ? words[i + 1] : null;

    if (prevWord && !prevWord.deleted && cStart - prevWord.end < 0.06 && cEnd - cStart > 0.14) {
      cStart += 0.03;
    }
    if (nextWord && !nextWord.deleted && nextWord.start - cEnd < 0.06 && cEnd - cStart > 0.14) {
      cEnd -= 0.03;
    }

    if (cEnd > cStart + 0.02) {
      ranges.push({ start: Number(cStart.toFixed(3)), end: Number(cEnd.toFixed(3)) });
    }
  }

  for (const s of silences) {
    if (s.deleted && s.cut_end > s.cut_start) {
      ranges.push({ start: s.cut_start, end: s.cut_end });
    }
  }
  for (const seg of manualSegments) {
    if (seg.deleted && seg.end > seg.start) {
      ranges.push({ start: seg.start, end: seg.end });
    }
  }

  return mergeCutRanges(ranges, Math.max(0.04, minKeepDuration));
}

export function computeEffectiveDuration(
  totalDuration: number,
  cutRanges: TimeRange[],
  speed = 1,
): number {
  const cutTotal = cutRanges.reduce((acc, r) => acc + Math.max(0, r.end - r.start), 0);
  return Math.max(0, (totalDuration - cutTotal) / Math.max(0.25, speed));
}

/**
 * Snaps a manual cut edge to the nearest natural word or silence boundary within `maxSnap`
 * seconds so manual scene cuts never chop mid-syllable.
 */
export function snapEdgeToNaturalBoundary(
  time: number,
  edge: 'start' | 'end',
  words: WordToken[],
  silences: SilenceGap[],
  duration: number,
  maxSnap = 0.22,
): number {
  if (words.length === 0 && silences.length === 0) {
    return Number(Math.max(0, Math.min(duration, time)).toFixed(3));
  }

  // If the edge lands right inside a spoken word, push it to the nearest safe word boundary
  for (const w of words) {
    if (w.deleted) continue;
    if (time > w.start + 0.015 && time < w.end - 0.015) {
      const distLeft = time - w.start;
      const distRight = w.end - time;
      const candidate =
        distLeft <= distRight ? Math.max(0, w.start - 0.02) : Math.min(duration, w.end + 0.02);
      if (Math.abs(candidate - time) <= Math.max(maxSnap, 0.35)) {
        return Number(candidate.toFixed(3));
      }
    }
  }

  // Otherwise snap to the closest silence boundary or word gap if within maxSnap
  const candidates: number[] = [];
  for (const s of silences) {
    candidates.push(edge === 'start' ? s.cut_start : s.cut_end);
  }
  for (const w of words) {
    if (!w.deleted) {
      candidates.push(edge === 'start' ? Math.min(duration, w.end + 0.02) : Math.max(0, w.start - 0.02));
    }
  }

  let best = time;
  let bestDist = maxSnap;
  for (const c of candidates) {
    const d = Math.abs(c - time);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return Number(Math.max(0, Math.min(duration, best)).toFixed(3));
}

/**
 * Applies a range cut (`delete` removes [cutStart, cutEnd], `keep-only` removes everything outside)
 * onto manualSegments and merges adjacent segments with the same deleted state.
 */
export function applyRangeCutToSegments(
  segments: ManualSegment[],
  cutStart: number,
  cutEnd: number,
  mode: 'delete' | 'keep-only',
  duration: number,
): ManualSegment[] {
  const s = Number(Math.max(0, Math.min(duration, Math.min(cutStart, cutEnd))).toFixed(3));
  const e = Number(Math.max(0, Math.min(duration, Math.max(cutStart, cutEnd))).toFixed(3));
  if (e - s < 0.05) return segments;

  const baseSegments =
    segments.length > 0
      ? segments
      : [{ id: 'seg_0', start: 0, end: duration, deleted: false }];

  const next: ManualSegment[] = [];
  const stamp = Date.now();
  let counter = 0;
  const makeId = () => `seg_${stamp}_${counter++}`;

  for (const seg of baseSegments) {
    if (mode === 'delete') {
      if (seg.end <= s + 0.02 || seg.start >= e - 0.02) {
        next.push(seg);
        continue;
      }
      if (s - seg.start > 0.04) {
        next.push({ id: makeId(), start: seg.start, end: s, deleted: seg.deleted });
      }
      const midStart = Math.max(seg.start, s);
      const midEnd = Math.min(seg.end, e);
      if (midEnd - midStart > 0.02) {
        next.push({ id: makeId(), start: midStart, end: midEnd, deleted: true });
      }
      if (seg.end - e > 0.04) {
        next.push({ id: makeId(), start: e, end: seg.end, deleted: seg.deleted });
      }
    } else {
      // keep-only: mark everything outside [s, e] as deleted, keep inside as not deleted
      if (seg.end <= s + 0.02 || seg.start >= e - 0.02) {
        next.push({ ...seg, deleted: true });
        continue;
      }
      if (s - seg.start > 0.04) {
        next.push({ id: makeId(), start: seg.start, end: s, deleted: true });
      }
      const midStart = Math.max(seg.start, s);
      const midEnd = Math.min(seg.end, e);
      if (midEnd - midStart > 0.02) {
        next.push({ id: makeId(), start: midStart, end: midEnd, deleted: false });
      }
      if (seg.end - e > 0.04) {
        next.push({ id: makeId(), start: e, end: seg.end, deleted: true });
      }
    }
  }

  // Merge adjacent segments that are both deleted to keep the timeline crisp and easy to restore
  const merged: ManualSegment[] = [];
  for (const seg of next) {
    const prev = merged[merged.length - 1];
    if (prev && prev.deleted && seg.deleted && Math.abs(prev.end - seg.start) < 0.05) {
      prev.end = seg.end;
    } else {
      merged.push(seg);
    }
  }
  return merged;
}

export function rebuildSubtitleCuesFromWords(
  words: WordToken[],
  maxWordsPerCue: number,
): SubtitleCue[] {
  const active = words.filter((w) => !w.deleted);
  if (active.length === 0) return [];

  const cues: SubtitleCue[] = [];
  let bucket: WordToken[] = [];

  const flush = () => {
    if (bucket.length === 0) return;
    cues.push({
      id: `cue_${cues.length}`,
      start: bucket[0].start,
      end: bucket[bucket.length - 1].end,
      text: bucket.map((w) => w.text.trim()).join(' '),
      words: [...bucket],
    });
    bucket = [];
  };

  for (const word of active) {
    if (bucket.length > 0) {
      const prev = bucket[bucket.length - 1];
      const pause = word.start - prev.end;
      const cueDur = word.end - bucket[0].start;
      const endsSentence = /[.!?]$/.test(prev.text.trim());
      if (bucket.length >= maxWordsPerCue || pause > 0.65 || cueDur > 3.2 || endsSentence) {
        flush();
      }
    }
    bucket.push(word);
  }
  flush();
  return cues;
}
