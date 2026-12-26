import React, { useMemo } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  MoveRight,
  Play,
  RotateCcw,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import { ClipSequenceItem } from '../api/studioExtras';
import { ClipClipboard, computeSequenceLayout } from '../utils/clipSequence';
import { formatTime } from '../utils/time';

interface ClipSequenceTrackProps {
  clipSequence: ClipSequenceItem[];
  activeIndex: number;
  clipboard: ClipClipboard | null;
  currentTime: number;
  onSelectClip: (index: number, startTime: number) => void;
  onMoveClip: (index: number, delta: -1 | 1) => void;
  onRemoveClip: (id: string) => void;
  onPasteAtPlayhead: () => void;
  onClearClipboard: () => void;
  onResetSequence: () => void;
}

export const ClipSequenceTrack: React.FC<ClipSequenceTrackProps> = ({
  clipSequence,
  activeIndex,
  clipboard,
  currentTime,
  onSelectClip,
  onMoveClip,
  onRemoveClip,
  onPasteAtPlayhead,
  onClearClipboard,
  onResetSequence,
}) => {
  const { items, totalDuration } = useMemo(
    () => computeSequenceLayout(clipSequence),
    [clipSequence],
  );

  if (clipSequence.length === 0 && !clipboard) return null;

  const safeTotal = Math.max(0.1, totalDuration);

  return (
    <div className="shrink-0 border-t border-studio-border bg-studio-panel flex flex-col select-none">
      {/* Compact Header / Clipboard Status Row */}
      <div className="h-7 px-3 border-b border-studio-border/80 flex items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-purple-300 flex items-center gap-1 shrink-0">
            <MoveRight className="w-3 h-3" />
            Lossless Clip Order
          </span>
          {clipSequence.length > 0 && (
            <span className="font-mono text-zinc-400 shrink-0">
              {clipSequence.length} clips · {formatTime(totalDuration, true)}
            </span>
          )}
          {clipboard && (
            <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-teal-500/15 border border-teal-400/45 text-teal-200 truncate">
              {clipboard.mode === 'cut' ? (
                <Scissors className="w-2.5 h-2.5 text-purple-300 shrink-0" />
              ) : (
                <Copy className="w-2.5 h-2.5 text-teal-300 shrink-0" />
              )}
              <span className="truncate">
                {clipboard.mode === 'cut' ? 'Cut' : 'Copied'}{' '}
                <strong className="font-mono">
                  {formatTime(clipboard.start, true)}–{formatTime(clipboard.end, true)}
                </strong>
              </span>
              <button
                onClick={onPasteAtPlayhead}
                title={`Paste at current playhead (${formatTime(currentTime, true)}) — Cmd+V`}
                className="px-1.5 py-0.2 rounded bg-teal-400 hover:bg-teal-300 text-zinc-950 font-semibold flex items-center gap-0.5 transition shrink-0"
              >
                <ClipboardPaste className="w-2.5 h-2.5" /> Paste at {formatTime(currentTime)}
              </button>
              <button
                onClick={onClearClipboard}
                title="Clear clipboard"
                className="text-teal-300 hover:text-white shrink-0"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          )}
        </div>

        {clipSequence.length > 0 && (
          <button
            onClick={onResetSequence}
            title="Revert all Cut/Copy/Paste rearrangements back to the original video order"
            className="flex items-center gap-1 px-2 py-0.5 rounded bg-studio-elevated hover:bg-zinc-800 text-zinc-300 border border-studio-border shrink-0 transition"
          >
            <RotateCcw className="w-2.5 h-2.5" /> Reset Order
          </button>
        )}
      </div>

      {/* Visual Ordered Clip Blocks */}
      {items.length > 0 && (
        <div className="flex h-10 bg-studio-bg">
          <div className="w-24 shrink-0 border-r border-studio-border bg-studio-panel px-2.5 flex items-center text-[10px] font-medium text-purple-300">
            Sequence
          </div>
          <div className="flex-1 flex items-center gap-1 px-1.5 py-1 overflow-x-auto">
            {items.map(({ item, index, dur }) => {
              const pct = Math.max(8, (dur / safeTotal) * 100);
              const isActive = index === activeIndex;
              const styleByKind =
                item.kind === 'moved'
                  ? 'bg-purple-500/25 border-purple-400/75 text-purple-100'
                  : item.kind === 'copied'
                  ? 'bg-teal-500/25 border-teal-400/75 text-teal-100'
                  : 'bg-zinc-800/80 border-zinc-600/80 text-zinc-200';

              return (
                <div
                  key={item.id}
                  style={{ flexBasis: `${pct}%`, minWidth: '112px' }}
                  onClick={() => onSelectClip(index, item.source_start)}
                  title={`${
                    item.kind === 'moved'
                      ? 'Moved clip'
                      : item.kind === 'copied'
                      ? 'Copied clip'
                      : 'Original clip'
                  }: ${formatTime(item.source_start, true)} → ${formatTime(item.source_end, true)} (${dur.toFixed(1)}s)`}
                  className={`h-full rounded-md border px-1.5 flex items-center justify-between gap-1 cursor-pointer transition shrink-0 ${styleByKind} ${
                    isActive ? 'ring-2 ring-white/80 shadow-sm' : 'hover:brightness-110'
                  }`}
                >
                  <div className="flex items-center gap-1 min-w-0">
                    <Play className="w-2.5 h-2.5 shrink-0 opacity-80 fill-current" />
                    {item.kind !== 'original' && (
                      <span
                        className={`text-[8px] font-bold uppercase px-1 rounded shrink-0 ${
                          item.kind === 'moved'
                            ? 'bg-purple-400 text-zinc-950'
                            : 'bg-teal-400 text-zinc-950'
                        }`}
                      >
                        {item.kind === 'moved' ? 'Moved' : 'Copy'}
                      </span>
                    )}
                    <span className="text-[9px] font-mono truncate">
                      {formatTime(item.source_start, true)}–{formatTime(item.source_end, true)}
                    </span>
                  </div>

                  <div
                    className="flex items-center gap-0.5 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      onClick={() => onMoveClip(index, -1)}
                      disabled={index === 0}
                      title="Move earlier"
                      className="p-0.5 rounded hover:bg-black/30 disabled:opacity-25"
                    >
                      <ChevronLeft className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => onMoveClip(index, 1)}
                      disabled={index === items.length - 1}
                      title="Move later"
                      className="p-0.5 rounded hover:bg-black/30 disabled:opacity-25"
                    >
                      <ChevronRight className="w-3 h-3" />
                    </button>
                    {items.length > 1 && (
                      <button
                        onClick={() => onRemoveClip(item.id)}
                        title="Remove clip from sequence"
                        className="p-0.5 rounded hover:bg-rose-500/40 text-zinc-300 hover:text-rose-200"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
