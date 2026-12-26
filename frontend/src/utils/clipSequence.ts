import { ClipSequenceItem } from '../api/studioExtras';
import { SilenceGap, SubtitleCue, TimeRange } from '../types/editor';

export interface ClipClipboardSlice {
  source_start: number;
  source_end: number;
}

export interface ClipClipboard {
  mode: 'cut' | 'copy';
  start: number;
  end: number;
  slices?: ClipClipboardSlice[];
  cutSeqRange?: TimeRange;
  label?: string;
}

export interface SequenceLayoutItem {
  item: ClipSequenceItem;
  index: number;
  dur: number;
  outStart: number;
  outEnd: number;
}

export interface ProjectedSubtitleCue {
  id: string;
  clipIndex: number;
  sourceStart: number;
  seqStart: number;
  seqEnd: number;
  text: string;
}

const MIN_SPAN = 0.05;

function round3(n: number): number {
  return Number(n.toFixed(3));
}

function makeSeqId(prefix = 'seq'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export function ensureBaseSequence(
  clipSequence: ClipSequenceItem[],
  duration: number,
): ClipSequenceItem[] {
  const safeDur = Math.max(0.1, round3(duration));
  if (clipSequence.length > 0) return clipSequence;
  return [
    {
      id: 'seq_base_0',
      source_start: 0,
      source_end: safeDur,
      kind: 'original',
    },
  ];
}

export function isSequenceModified(
  clipSequence: ClipSequenceItem[],
  duration: number,
): boolean {
  if (clipSequence.length === 0) return false;
  if (
    clipSequence.length === 1 &&
    clipSequence[0].kind === 'original' &&
    clipSequence[0].source_start <= 0.05 &&
    Math.abs(clipSequence[0].source_end - duration) <= 0.08
  ) {
    return false;
  }
  return true;
}

export function computeSequenceLayout(clipSequence: ClipSequenceItem[]): {
  items: SequenceLayoutItem[];
  totalDuration: number;
} {
  const items: SequenceLayoutItem[] = [];
  let cursor = 0;
  for (let i = 0; i < clipSequence.length; i++) {
    const item = clipSequence[i];
    const dur = Math.max(0.01, round3(item.source_end - item.source_start));
    items.push({
      item,
      index: i,
      dur,
      outStart: round3(cursor),
      outEnd: round3(cursor + dur),
    });
    cursor += dur;
  }
  return { items, totalDuration: round3(cursor) };
}

/**
 * Converts (activeSequenceIndex, currentSourceTime) -> sequence timeline position (seconds).
 */
export function sourceToSequenceTime(
  clipSequence: ClipSequenceItem[],
  activeIndex: number,
  sourceTime: number,
): number {
  if (clipSequence.length === 0) return Math.max(0, sourceTime);
  const { items } = computeSequenceLayout(clipSequence);
  const idx = Math.max(0, Math.min(items.length - 1, activeIndex));
  const row = items[idx];
  const local = Math.max(0, Math.min(row.dur, sourceTime - row.item.source_start));
  return round3(row.outStart + local);
}

/**
 * Converts a sequence timeline position (seconds) -> { index, sourceTime, item }.
 */
export function sequenceTimeToSource(
  clipSequence: ClipSequenceItem[],
  seqTime: number,
): { index: number; sourceTime: number; item: ClipSequenceItem } | null {
  if (clipSequence.length === 0) return null;
  const { items, totalDuration } = computeSequenceLayout(clipSequence);
  const clamped = Math.max(0, Math.min(totalDuration, seqTime));
  for (let i = 0; i < items.length; i++) {
    const row = items[i];
    if (clamped <= row.outEnd + 0.001 || i === items.length - 1) {
      const offset = Math.max(0, Math.min(row.dur, clamped - row.outStart));
      return {
        index: i,
        sourceTime: round3(row.item.source_start + offset),
        item: row.item,
      };
    }
  }
  const last = items[items.length - 1];
  return { index: last.index, sourceTime: last.item.source_end, item: last.item };
}

/**
 * Extracts the exact underlying source slices for a [seqStart, seqEnd] selection on the timeline.
 */
export function extractSlicesFromSequence(
  clipSequence: ClipSequenceItem[],
  seqStart: number,
  seqEnd: number,
  duration: number,
): ClipClipboardSlice[] {
  const base = ensureBaseSequence(clipSequence, duration);
  const { items, totalDuration } = computeSequenceLayout(base);
  const s = Math.max(0, Math.min(totalDuration, Math.min(seqStart, seqEnd)));
  const e = Math.max(0, Math.min(totalDuration, Math.max(seqStart, seqEnd)));
  if (e - s < MIN_SPAN) return [];

  const slices: ClipClipboardSlice[] = [];
  for (const row of items) {
    const ovS = Math.max(s, row.outStart);
    const ovE = Math.min(e, row.outEnd);
    if (ovE - ovS < 0.02) continue;
    const srcS = round3(row.item.source_start + (ovS - row.outStart));
    const srcE = round3(row.item.source_start + (ovE - row.outStart));
    if (srcE - srcS >= 0.02) {
      slices.push({ source_start: srcS, source_end: srcE });
    }
  }
  return slices;
}

/**
 * Removes a [seqStart, seqEnd] range in sequence coordinates from the sequence.
 */
export function removeSeqRangeFromSequence(
  clipSequence: ClipSequenceItem[],
  seqStart: number,
  seqEnd: number,
  duration: number,
): ClipSequenceItem[] {
  const base = ensureBaseSequence(clipSequence, duration);
  const { items, totalDuration } = computeSequenceLayout(base);
  const s = Math.max(0, Math.min(totalDuration, Math.min(seqStart, seqEnd)));
  const e = Math.max(0, Math.min(totalDuration, Math.max(seqStart, seqEnd)));
  if (e - s < MIN_SPAN) return base;

  const next: ClipSequenceItem[] = [];
  for (const row of items) {
    if (row.outEnd <= s + 0.01 || row.outStart >= e - 0.01) {
      next.push(row.item);
      continue;
    }
    if (s > row.outStart + MIN_SPAN) {
      const leftDur = s - row.outStart;
      next.push({
        ...row.item,
        id: makeSeqId('seq'),
        source_end: round3(row.item.source_start + leftDur),
      });
    }
    if (row.outEnd > e + MIN_SPAN) {
      const rightSkip = e - row.outStart;
      next.push({
        ...row.item,
        id: makeSeqId('seq'),
        source_start: round3(row.item.source_start + rightSkip),
      });
    }
  }
  return next.length > 0 ? next : base;
}

/**
 * Splits the clip sequence at a sequence timestamp (for the Split tool when sequence is active).
 */
export function splitSequenceAtTime(
  clipSequence: ClipSequenceItem[],
  seqTime: number,
): ClipSequenceItem[] {
  if (clipSequence.length === 0) return clipSequence;
  const { items } = computeSequenceLayout(clipSequence);
  const next: ClipSequenceItem[] = [];
  for (const row of items) {
    if (seqTime > row.outStart + 0.08 && seqTime < row.outEnd - 0.08) {
      const splitSrc = round3(row.item.source_start + (seqTime - row.outStart));
      next.push({ ...row.item, id: makeSeqId('seq'), source_end: splitSrc });
      next.push({ ...row.item, id: makeSeqId('seq'), source_start: splitSrc });
    } else {
      next.push(row.item);
    }
  }
  return next;
}

/**
 * Inserts a Cut (move) or Copy clipboard into `clipSequence` at `insertAtSeqTime`.
 * Adjusts target timestamp cleanly when removing the original Cut range first.
 */
export function pasteClipIntoSequence(
  clipSequence: ClipSequenceItem[],
  clipboard: ClipClipboard,
  insertAtSeqTime: number,
  duration: number,
): { nextSequence: ClipSequenceItem[]; insertedIndex: number } {
  const base = ensureBaseSequence(clipSequence, duration);
  const rawSlices: ClipClipboardSlice[] =
    clipboard.slices && clipboard.slices.length > 0
      ? clipboard.slices
      : [{ source_start: clipboard.start, source_end: clipboard.end }];

  const validSlices = rawSlices
    .map((sl) => ({
      source_start: round3(Math.max(0, Math.min(duration, Math.min(sl.source_start, sl.source_end)))),
      source_end: round3(Math.max(0, Math.min(duration, Math.max(sl.source_start, sl.source_end)))),
    }))
    .filter((sl) => sl.source_end - sl.source_start >= MIN_SPAN);

  if (validSlices.length === 0) {
    return { nextSequence: clipSequence, insertedIndex: 0 };
  }

  const newClips: ClipSequenceItem[] = validSlices.map((sl) => ({
    id: makeSeqId(clipboard.mode === 'cut' ? 'moved' : 'copied'),
    source_start: sl.source_start,
    source_end: sl.source_end,
    kind: clipboard.mode === 'cut' ? 'moved' : 'copied',
    label: clipboard.label,
    ignore_cuts: false,
  }));

  let working = base;
  let adjustedInsertT = Math.max(0, insertAtSeqTime);

  if (clipboard.mode === 'cut') {
    const cutRange = clipboard.cutSeqRange || { start: clipboard.start, end: clipboard.end };
    const cutS = Math.min(cutRange.start, cutRange.end);
    const cutE = Math.max(cutRange.start, cutRange.end);
    const cutLen = Math.max(0, cutE - cutS);
    working = removeSeqRangeFromSequence(base, cutS, cutE, duration);
    if (adjustedInsertT >= cutE) {
      adjustedInsertT = Math.max(0, adjustedInsertT - cutLen);
    } else if (adjustedInsertT > cutS) {
      adjustedInsertT = cutS;
    }
  }

  const { items, totalDuration } = computeSequenceLayout(working);
  const targetT = round3(Math.max(0, Math.min(totalDuration, adjustedInsertT)));

  if (targetT <= 0.05) {
    return { nextSequence: [...newClips, ...working], insertedIndex: 0 };
  }
  if (targetT >= totalDuration - 0.05) {
    return { nextSequence: [...working, ...newClips], insertedIndex: working.length };
  }

  const next: ClipSequenceItem[] = [];
  let insertedIndex = working.length;
  let inserted = false;

  for (const row of items) {
    if (!inserted && targetT <= row.outStart + 0.04) {
      insertedIndex = next.length;
      next.push(...newClips);
      inserted = true;
    }

    if (!inserted && targetT > row.outStart + 0.04 && targetT < row.outEnd - 0.04) {
      const splitSrc = round3(row.item.source_start + (targetT - row.outStart));
      next.push({ ...row.item, id: makeSeqId('seq'), source_end: splitSrc });
      insertedIndex = next.length;
      next.push(...newClips);
      next.push({ ...row.item, id: makeSeqId('seq'), source_start: splitSrc });
      inserted = true;
    } else {
      next.push(row.item);
    }
  }

  if (!inserted) {
    insertedIndex = next.length;
    next.push(...newClips);
  }

  return { nextSequence: next, insertedIndex };
}

/**
 * Slices and rearranges the 360-bar waveform peaks array so the Waveform track
 * visually moves/duplicates audio along with the rearranged video frames.
 */
export function buildSequencedWaveform(
  sourcePeaks: number[],
  sourceDuration: number,
  clipSequence: ClipSequenceItem[],
  outBars = 360,
): number[] {
  if (!sourcePeaks.length || sourceDuration <= 0.05 || clipSequence.length === 0) {
    return sourcePeaks;
  }
  const { items, totalDuration } = computeSequenceLayout(clipSequence);
  if (totalDuration <= 0.05) return sourcePeaks;

  const result: number[] = [];
  const srcLen = sourcePeaks.length;

  for (let i = 0; i < outBars; i++) {
    const seqT = ((i + 0.5) / outBars) * totalDuration;
    let srcT = 0;
    for (let k = 0; k < items.length; k++) {
      const row = items[k];
      if (seqT <= row.outEnd || k === items.length - 1) {
        srcT = row.item.source_start + Math.max(0, Math.min(row.dur, seqT - row.outStart));
        break;
      }
    }
    const peakIdx = Math.max(0, Math.min(srcLen - 1, Math.floor((srcT / sourceDuration) * srcLen)));
    result.push(sourcePeaks[peakIdx]);
  }
  return result;
}

/**
 * Projects source-time SilenceGaps onto the rearranged sequence timeline for WaveformTrack display.
 */
export function projectSilencesToSequence(
  silences: SilenceGap[],
  clipSequence: ClipSequenceItem[],
): SilenceGap[] {
  if (clipSequence.length === 0 || silences.length === 0) return silences;
  const { items } = computeSequenceLayout(clipSequence);
  const out: SilenceGap[] = [];
  for (const row of items) {
    if (row.item.ignore_cuts) continue;
    for (const sil of silences) {
      const ovS = Math.max(sil.cut_start, row.item.source_start);
      const ovE = Math.min(sil.cut_end, row.item.source_end);
      if (ovE - ovS < 0.04) continue;
      out.push({
        ...sil,
        id: `${sil.id}_c${row.index}`,
        start: round3(row.outStart + (ovS - row.item.source_start)),
        end: round3(row.outStart + (ovE - row.item.source_start)),
        cut_start: round3(row.outStart + (ovS - row.item.source_start)),
        cut_end: round3(row.outStart + (ovE - row.item.source_start)),
      });
    }
  }
  return out;
}

/**
 * Projects source-time SubtitleCues onto the rearranged sequence timeline so captions
 * move or duplicate visibly alongside their video frames.
 */
export function projectSubtitlesToSequence(
  subtitles: SubtitleCue[],
  clipSequence: ClipSequenceItem[],
): ProjectedSubtitleCue[] {
  if (subtitles.length === 0) return [];
  if (clipSequence.length === 0) {
    return subtitles.map((c) => ({
      id: c.id,
      clipIndex: 0,
      sourceStart: c.start,
      seqStart: c.start,
      seqEnd: c.end,
      text: c.text,
    }));
  }

  const { items } = computeSequenceLayout(clipSequence);
  const out: ProjectedSubtitleCue[] = [];
  for (const row of items) {
    for (const cue of subtitles) {
      const ovS = Math.max(cue.start, row.item.source_start);
      const ovE = Math.min(cue.end, row.item.source_end);
      if (ovE - ovS < 0.04) continue;
      out.push({
        id: `${cue.id}_c${row.index}`,
        clipIndex: row.index,
        sourceStart: round3(ovS),
        seqStart: round3(row.outStart + (ovS - row.item.source_start)),
        seqEnd: round3(row.outStart + (ovE - row.item.source_start)),
        text: cue.text,
      });
    }
  }
  return out;
}

export function moveSequenceItem(
  clipSequence: ClipSequenceItem[],
  index: number,
  delta: -1 | 1,
): ClipSequenceItem[] {
  const nextIdx = index + delta;
  if (index < 0 || index >= clipSequence.length || nextIdx < 0 || nextIdx >= clipSequence.length) {
    return clipSequence;
  }
  const copy = [...clipSequence];
  const [item] = copy.splice(index, 1);
  copy.splice(nextIdx, 0, item);
  return copy;
}

export function removeSequenceItem(
  clipSequence: ClipSequenceItem[],
  id: string,
): ClipSequenceItem[] {
  if (clipSequence.length <= 1) return clipSequence;
  return clipSequence.filter((item) => item.id !== id);
}

export function resolveSequencedPlaybackStep(
  clipSequence: ClipSequenceItem[],
  activeIndex: number,
  currentVideoTime: number,
  cutRanges: TimeRange[],
  skipCuts: boolean,
  loopPlayback: boolean,
):
  | { action: 'continue' }
  | { action: 'seek'; nextIndex: number; targetTime: number }
  | { action: 'pause'; nextIndex: number; targetTime: number } {
  if (clipSequence.length === 0) return { action: 'continue' };
  const idx = Math.max(0, Math.min(clipSequence.length - 1, activeIndex));
  const seg = clipSequence[idx];

  if (skipCuts && !seg.ignore_cuts && cutRanges.length > 0) {
    const hit = cutRanges.find(
      (r) =>
        currentVideoTime >= r.start &&
        currentVideoTime < r.end - 0.03 &&
        r.start >= seg.source_start - 0.05 &&
        r.start < seg.source_end - 0.03,
    );
    if (hit) {
      if (hit.end < seg.source_end - 0.05) {
        return { action: 'seek', nextIndex: idx, targetTime: hit.end + 0.01 };
      }
      const nextIdx = idx + 1;
      if (nextIdx < clipSequence.length) {
        return { action: 'seek', nextIndex: nextIdx, targetTime: clipSequence[nextIdx].source_start };
      }
      if (loopPlayback) {
        return { action: 'seek', nextIndex: 0, targetTime: clipSequence[0].source_start };
      }
      return { action: 'pause', nextIndex: idx, targetTime: seg.source_end };
    }
  }

  if (currentVideoTime >= seg.source_end - 0.035) {
    const nextIdx = idx + 1;
    if (nextIdx < clipSequence.length) {
      return { action: 'seek', nextIndex: nextIdx, targetTime: clipSequence[nextIdx].source_start };
    }
    if (loopPlayback) {
      return { action: 'seek', nextIndex: 0, targetTime: clipSequence[0].source_start };
    }
    return { action: 'pause', nextIndex: idx, targetTime: seg.source_end };
  }

  return { action: 'continue' };
}
