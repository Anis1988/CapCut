import { ClipSequenceItem } from '../api/studioExtras';
import { TimeRange } from '../types/editor';

export interface ClipClipboard {
  mode: 'cut' | 'copy';
  start: number;
  end: number;
  label?: string;
}

export interface SequenceLayoutItem {
  item: ClipSequenceItem;
  index: number;
  dur: number;
  outStart: number;
  outEnd: number;
}

const MIN_SPAN = 0.05;

function round3(n: number): number {
  return Number(n.toFixed(3));
}

function makeSeqId(prefix = 'seq'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Ensures we have a concrete sequence to edit. When empty, initializes to a single
 * untouched [0, duration] original clip.
 */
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

/**
 * Returns true if the sequence represents any custom rearrangement, cut-move, or copy-paste
 * (as opposed to the untouched [0, duration] source video).
 */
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

/**
 * Removes a source range [cutStart, cutEnd] from original items in the sequence
 * (used when moving an A–B selection via Cut + Paste).
 */
export function removeRangeFromSequence(
  clipSequence: ClipSequenceItem[],
  cutStart: number,
  cutEnd: number,
  duration: number,
): ClipSequenceItem[] {
  const base = ensureBaseSequence(clipSequence, duration);
  const s = round3(Math.max(0, Math.min(duration, Math.min(cutStart, cutEnd))));
  const e = round3(Math.max(0, Math.min(duration, Math.max(cutStart, cutEnd))));
  if (e - s < MIN_SPAN) return base;

  const next: ClipSequenceItem[] = [];
  let removedOnce = false;

  for (const item of base) {
    // Only carve out of untouched original spans (or first matching span) so previously pasted copies remain intact
    const overlaps = item.source_end > s + 0.02 && item.source_start < e - 0.02;
    if (!overlaps || (removedOnce && item.kind !== 'original')) {
      next.push(item);
      continue;
    }

    if (item.kind === 'original' || !removedOnce) {
      removedOnce = true;
      if (s - item.source_start >= MIN_SPAN) {
        next.push({
          ...item,
          id: makeSeqId('seq'),
          source_end: s,
        });
      }
      if (item.source_end - e >= MIN_SPAN) {
        next.push({
          ...item,
          id: makeSeqId('seq'),
          source_start: e,
        });
      }
    } else {
      next.push(item);
    }
  }

  return next;
}

/**
 * Inserts a copied or cut-moved A–B segment into the clip sequence at `insertAtSourceTime`
 * (or at an explicit `insertAfterIndex` if provided).
 */
export function pasteClipIntoSequence(
  clipSequence: ClipSequenceItem[],
  clipboard: ClipClipboard,
  insertAtSourceTime: number,
  duration: number,
  insertAtIndex?: number,
): ClipSequenceItem[] {
  const clipStart = round3(Math.max(0, Math.min(duration, Math.min(clipboard.start, clipboard.end))));
  const clipEnd = round3(Math.max(0, Math.min(duration, Math.max(clipboard.start, clipboard.end))));
  if (clipEnd - clipStart < MIN_SPAN) return clipSequence;

  const newClip: ClipSequenceItem = {
    id: makeSeqId(clipboard.mode === 'cut' ? 'moved' : 'copied'),
    source_start: clipStart,
    source_end: clipEnd,
    kind: clipboard.mode === 'cut' ? 'moved' : 'copied',
    label: clipboard.label,
    ignore_cuts: false,
  };

  let working =
    clipboard.mode === 'cut'
      ? removeRangeFromSequence(clipSequence, clipStart, clipEnd, duration)
      : ensureBaseSequence(clipSequence, duration);

  if (typeof insertAtIndex === 'number') {
    const idx = Math.max(0, Math.min(working.length, insertAtIndex));
    const copy = [...working];
    copy.splice(idx, 0, newClip);
    return copy;
  }

  const targetT = round3(Math.max(0, Math.min(duration, insertAtSourceTime)));

  // If pasting at the very beginning
  if (targetT <= 0.06) {
    return [newClip, ...working];
  }

  // If pasting at the very end
  if (targetT >= duration - 0.06) {
    return [...working, newClip];
  }

  // Find a sequence item that contains `targetT` (preferring an original span)
  let splitIdx = working.findIndex(
    (item) => item.kind === 'original' && targetT > item.source_start + 0.04 && targetT < item.source_end - 0.04,
  );
  if (splitIdx === -1) {
    splitIdx = working.findIndex(
      (item) => targetT > item.source_start + 0.04 && targetT < item.source_end - 0.04,
    );
  }

  if (splitIdx !== -1) {
    const target = working[splitIdx];
    const left: ClipSequenceItem = {
      ...target,
      id: makeSeqId('seq'),
      source_end: targetT,
    };
    const right: ClipSequenceItem = {
      ...target,
      id: makeSeqId('seq'),
      source_start: targetT,
    };
    const updated = [...working];
    updated.splice(splitIdx, 1, left, newClip, right);
    return updated;
  }

  // Otherwise insert right after the last item whose source_end <= targetT + 0.05
  let afterIdx = -1;
  for (let i = 0; i < working.length; i++) {
    if (working[i].source_end <= targetT + 0.05) {
      afterIdx = i;
    }
  }
  const updated = [...working];
  updated.splice(afterIdx + 1, 0, newClip);
  return updated;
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
 * Given the active sequence index and current HTML5 video time, determines whether playback
 * should jump to the next clip in the sequence (or skip an active cut inside the current clip).
 */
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

  // Skip deleted filler/silence inside current clip if applicable
  if (skipCuts && !seg.ignore_cuts && cutRanges.length > 0) {
    const hit = cutRanges.find(
      (r) => currentVideoTime >= r.start && currentVideoTime < r.end - 0.03 && r.start >= seg.source_start - 0.05,
    );
    if (hit) {
      if (hit.end < seg.source_end - 0.05) {
        return { action: 'seek', nextIndex: idx, targetTime: hit.end + 0.01 };
      }
      // Cut reaches end of this clip -> advance to next clip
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

  // Reached end of current clip -> jump to next clip in sequence
  if (currentVideoTime >= seg.source_end - 0.03) {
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
