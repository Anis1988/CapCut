import { create } from 'zustand';
import { temporal } from 'zundo';
import { ClipSequenceItem } from '../api/studioExtras';
import {
  ManualSegment,
  RemovalRegion,
  RetakeGroup,
  SilenceGap,
  SubtitleCue,
  WordToken,
} from '../types/editor';

export interface EditableSlice {
  words: WordToken[];
  silences: SilenceGap[];
  retakes: RetakeGroup[];
  manualSegments: ManualSegment[];
  subtitles: SubtitleCue[];
  removalRegions: RemovalRegion[];
  clipSequence: ClipSequenceItem[];
}

export interface EditorStoreState extends EditableSlice {
  setWords: (words: WordToken[]) => void;
  setSilences: (silences: SilenceGap[] | ((prev: SilenceGap[]) => SilenceGap[])) => void;
  setRetakes: (retakes: RetakeGroup[] | ((prev: RetakeGroup[]) => RetakeGroup[])) => void;
  setManualSegments: (
    segs: ManualSegment[] | ((prev: ManualSegment[]) => ManualSegment[]),
  ) => void;
  setSubtitles: (cues: SubtitleCue[] | ((prev: SubtitleCue[]) => SubtitleCue[])) => void;
  setRemovalRegions: (
    regs: RemovalRegion[] | ((prev: RemovalRegion[]) => RemovalRegion[]),
  ) => void;
  setClipSequence: (
    seq: ClipSequenceItem[] | ((prev: ClipSequenceItem[]) => ClipSequenceItem[]),
  ) => void;
  applyBatch: (patch: Partial<EditableSlice>) => void;
  resetEditable: (duration: number, initialSegments?: ManualSegment[]) => void;
}

const EMPTY_EDITABLE: EditableSlice = {
  words: [],
  silences: [],
  retakes: [],
  manualSegments: [],
  subtitles: [],
  removalRegions: [],
  clipSequence: [],
};

export const useEditorStore = create<EditorStoreState>()(
  temporal(
    (set) => ({
      ...EMPTY_EDITABLE,
      setWords: (words) => set({ words }),
      setSilences: (silences) =>
        set((s) => ({
          silences: typeof silences === 'function' ? silences(s.silences) : silences,
        })),
      setRetakes: (retakes) =>
        set((s) => ({
          retakes: typeof retakes === 'function' ? retakes(s.retakes) : retakes,
        })),
      setManualSegments: (manualSegments) =>
        set((s) => ({
          manualSegments:
            typeof manualSegments === 'function'
              ? manualSegments(s.manualSegments)
              : manualSegments,
        })),
      setSubtitles: (subtitles) =>
        set((s) => ({
          subtitles: typeof subtitles === 'function' ? subtitles(s.subtitles) : subtitles,
        })),
      setRemovalRegions: (removalRegions) =>
        set((s) => ({
          removalRegions:
            typeof removalRegions === 'function'
              ? removalRegions(s.removalRegions)
              : removalRegions,
        })),
      setClipSequence: (clipSequence) =>
        set((s) => ({
          clipSequence:
            typeof clipSequence === 'function' ? clipSequence(s.clipSequence) : clipSequence,
        })),
      applyBatch: (patch) => set((s) => ({ ...s, ...patch })),
      resetEditable: (duration, initialSegments) =>
        set({
          ...EMPTY_EDITABLE,
          manualSegments:
            initialSegments && initialSegments.length > 0
              ? initialSegments
              : [{ id: 'seg_0', start: 0, end: duration, deleted: false }],
          clipSequence: [],
        }),
    }),
    {
      limit: 50,
      partialize: (state): EditableSlice => ({
        words: state.words,
        silences: state.silences,
        retakes: state.retakes,
        manualSegments: state.manualSegments,
        subtitles: state.subtitles,
        removalRegions: state.removalRegions,
        clipSequence: state.clipSequence,
      }),
    },
  ),
);
