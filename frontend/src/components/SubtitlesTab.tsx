import React from 'react';
import { Download, Plus, Subtitles, Trash2 } from 'lucide-react';
import { SubtitleCue, SubtitlePreset, SubtitleStyle } from '../types/editor';
import { formatTime } from '../utils/time';

interface SubtitlesTabProps {
  hasProject: boolean;
  subtitles: SubtitleCue[];
  style: SubtitleStyle;
  currentTime: number;
  onChangeStyle: (patch: Partial<SubtitleStyle>) => void;
  onRechunkWords: (maxWords: number) => void;
  onUpdateCueText: (cueId: string, text: string) => void;
  onDeleteCue: (cueId: string) => void;
  onAddManualCue: () => void;
  onDownloadSubtitle: (fmt: 'srt' | 'vtt') => void;
  onSeek: (time: number) => void;
}

const PRESETS: Array<{ id: SubtitlePreset; label: string; desc: string }> = [
  { id: 'hormozi', label: 'Bold Pop', desc: 'Word highlight + scale' },
  { id: 'karaoke', label: 'Karaoke', desc: 'Active word color' },
  { id: 'classic', label: 'Classic Box', desc: 'Dark caption bar' },
  { id: 'minimal', label: 'Minimal', desc: 'Clean modern look' },
  { id: 'neon', label: 'Neon Glow', desc: 'Vibrant outline' },
];

export const SubtitlesTab: React.FC<SubtitlesTabProps> = ({
  hasProject,
  subtitles,
  style,
  currentTime,
  onChangeStyle,
  onRechunkWords,
  onUpdateCueText,
  onDeleteCue,
  onAddManualCue,
  onDownloadSubtitle,
  onSeek,
}) => {
  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video to generate and customize auto-subtitles.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      {/* Header Toggle & Export */}
      <div className="flex items-center justify-between p-3 rounded-xl bg-studio-bg border border-studio-border">
        <div className="flex items-center gap-2">
          <Subtitles className="w-4 h-4 text-cyan-400" />
          <span className="text-xs font-semibold text-white">Show Subtitles</span>
        </div>
        <input
          type="checkbox"
          checked={style.enabled}
          onChange={(e) => onChangeStyle({ enabled: e.target.checked })}
          className="w-4 h-4 accent-cyan-400 cursor-pointer"
        />
      </div>

      {/* Style Presets */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-zinc-300">Caption Style Preset</div>
        <div className="grid grid-cols-2 gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => onChangeStyle({ preset: p.id })}
              className={`p-2.5 rounded-xl border text-left transition ${
                style.preset === p.id
                  ? 'bg-cyan-400/15 border-cyan-400 text-white'
                  : 'bg-studio-bg border-studio-border text-zinc-300 hover:border-zinc-600'
              }`}
            >
              <div className="text-xs font-semibold">{p.label}</div>
              <div className="text-[10px] text-zinc-400 mt-0.5">{p.desc}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Styling Sliders & Colors */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3 text-[11px]">
        <div>
          <div className="flex justify-between text-zinc-400 mb-0.5">
            <span>Font Size</span>
            <span className="font-mono text-zinc-200">{style.font_size}px</span>
          </div>
          <input
            type="range"
            min={28}
            max={96}
            value={style.font_size}
            onChange={(e) => onChangeStyle({ font_size: parseInt(e.target.value, 10) })}
            className="w-full h-1.5"
          />
        </div>

        <div>
          <div className="flex justify-between text-zinc-400 mb-0.5">
            <span>Vertical Position</span>
            <span className="font-mono text-zinc-200">{style.position_y}%</span>
          </div>
          <input
            type="range"
            min={15}
            max={92}
            value={style.position_y}
            onChange={(e) => onChangeStyle({ position_y: parseInt(e.target.value, 10) })}
            className="w-full h-1.5"
          />
        </div>

        <div>
          <div className="flex justify-between text-zinc-400 mb-0.5">
            <span>Words Per Caption</span>
            <span className="font-mono text-zinc-200">{style.max_words_per_line} words</span>
          </div>
          <input
            type="range"
            min={2}
            max={10}
            value={style.max_words_per_line}
            onChange={(e) => {
              const val = parseInt(e.target.value, 10);
              onChangeStyle({ max_words_per_line: val });
              onRechunkWords(val);
            }}
            className="w-full h-1.5"
          />
        </div>

        <div className="grid grid-cols-3 gap-2 pt-1">
          <label className="flex flex-col gap-1 text-zinc-400">
            Text
            <input
              type="color"
              value={style.primary_color}
              onChange={(e) => onChangeStyle({ primary_color: e.target.value })}
              className="w-full h-7 rounded bg-transparent cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1 text-zinc-400">
            Highlight
            <input
              type="color"
              value={style.highlight_color}
              onChange={(e) => onChangeStyle({ highlight_color: e.target.value })}
              className="w-full h-7 rounded bg-transparent cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1 text-zinc-400">
            Outline
            <input
              type="color"
              value={style.outline_color}
              onChange={(e) => onChangeStyle({ outline_color: e.target.value })}
              className="w-full h-7 rounded bg-transparent cursor-pointer"
            />
          </label>
        </div>

        <label className="flex items-center justify-between pt-1 cursor-pointer">
          <span className="text-zinc-300">ALL CAPS Styling</span>
          <input
            type="checkbox"
            checked={style.uppercase}
            onChange={(e) => onChangeStyle({ uppercase: e.target.checked })}
            className="accent-cyan-400"
          />
        </label>
      </div>

      {/* Export SRT/VTT */}
      {subtitles.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => onDownloadSubtitle('srt')}
            className="py-1.5 rounded-lg bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border text-xs flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-cyan-400" />
            Export .SRT
          </button>
          <button
            onClick={() => onDownloadSubtitle('vtt')}
            className="py-1.5 rounded-lg bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border text-xs flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-cyan-400" />
            Export .VTT
          </button>
        </div>
      )}

      {/* Editable Cues List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-300">
            Captions ({subtitles.length})
          </span>
          <button
            onClick={onAddManualCue}
            className="flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
          >
            <Plus className="w-3.5 h-3.5" /> Add at {formatTime(currentTime)}
          </button>
        </div>

        <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
          {subtitles.length === 0 ? (
            <div className="text-[11px] text-zinc-500 p-3 rounded-lg bg-studio-bg border border-studio-border text-center">
              No captions yet. Run Auto-Transcribe in Smart Cut or add captions manually.
            </div>
          ) : (
            subtitles.map((cue) => {
              const active = currentTime >= cue.start && currentTime <= cue.end;
              return (
                <div
                  key={cue.id}
                  onClick={() => onSeek(cue.start)}
                  className={`p-2 rounded-lg border transition cursor-pointer ${
                    active
                      ? 'bg-cyan-400/10 border-cyan-400/50'
                      : 'bg-studio-bg border-studio-border hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-mono text-zinc-400">
                      {formatTime(cue.start, true)} → {formatTime(cue.end, true)}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCue(cue.id);
                      }}
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={cue.text}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => onUpdateCueText(cue.id, e.target.value)}
                    className="w-full bg-studio-panel border border-studio-border rounded px-2 py-1 text-xs text-zinc-100"
                  />
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
