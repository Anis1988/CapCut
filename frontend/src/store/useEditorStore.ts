import { create } from 'zustand';
import { temporal } from 'zundo';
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
  applyBatch: (patch: Partial<EditableSlice>) => void;
  resetEditable: (duration: number) => void;
}

const EMPTY_EDITABLE: EditableSlice = {
  words: [],
  silences: [],
  retakes: [],
  manualSegments: [],
  subtitles: [],
  removalRegions: [],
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
      applyBatch: (patch) => set((s) => ({ ...s, ...patch })),
      resetEditable: (duration) =>
        set({
          ...EMPTY_EDITABLE,
          manualSegments: [{ id: 'seg_0', start: 0, end: duration, deleted: false }],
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
      }),
    },
  ),
);
