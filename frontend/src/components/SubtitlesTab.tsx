import React from 'react';
import { Download, Plus, Sparkles, Subtitles, Trash2 } from 'lucide-react';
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
  onDownloadSubtitle: (format: 'srt' | 'vtt') => void;
  onSeek: (time: number) => void;
}

const PRESETS: Array<{ id: SubtitlePreset; label: string; desc: string }> = [
  { id: 'hormozi', label: 'Bold Pop', desc: 'Word highlight + scale' },
  { id: 'karaoke', label: 'Karaoke', desc: 'Color word highlight' },
  { id: 'classic', label: 'Classic Box', desc: 'Dark caption bar' },
  { id: 'minimal', label: 'Minimal', desc: 'Clean lightweight' },
  { id: 'neon', label: 'Neon Glow', desc: 'Glowing accent text' },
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
        Upload a video and run Auto-Transcribe to generate CapCut-style animated subtitles.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      {/* Enable & Style Presets */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Subtitles className="w-3.5 h-3.5 text-cyan-400" />
            Caption Style
          </div>
          <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={style.enabled}
              onChange={(e) => onChangeStyle({ enabled: e.target.checked })}
              className="accent-cyan-400"
            />
            Show Captions
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => onChangeStyle({ preset: p.id })}
              className={`p-2 rounded-lg border text-left transition ${
                style.preset === p.id
                  ? 'bg-cyan-400/15 border-cyan-400 text-white'
                  : 'bg-studio-panel border-studio-border text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <div className="text-xs font-semibold">{p.label}</div>
              <div className="text-[10px] text-zinc-500">{p.desc}</div>
            </button>
          ))}
        </div>

        {/* Sliders & Colors */}
        <div className="space-y-2.5 text-[11px] pt-1">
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
              min={1}
              max={8}
              value={style.max_words_per_line}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                onChangeStyle({ max_words_per_line: n });
                onRechunkWords(n);
              }}
              className="w-full h-1.5"
            />
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1">
            <label className="flex flex-col gap-1 text-zinc-400">
              <span>Text</span>
              <input
                type="color"
                value={style.primary_color}
                onChange={(e) => onChangeStyle({ primary_color: e.target.value })}
                className="w-full h-7 rounded bg-studio-panel border border-studio-border cursor-pointer"
              />
            </label>
            <label className="flex flex-col gap-1 text-zinc-400">
              <span>Highlight</span>
              <input
                type="color"
                value={style.highlight_color}
                onChange={(e) => onChangeStyle({ highlight_color: e.target.value })}
                className="w-full h-7 rounded bg-studio-panel border border-studio-border cursor-pointer"
              />
            </label>
            <label className="flex flex-col gap-1 text-zinc-400">
              <span>Outline</span>
              <input
                type="color"
                value={style.outline_color}
                onChange={(e) => onChangeStyle({ outline_color: e.target.value })}
                className="w-full h-7 rounded bg-studio-panel border border-studio-border cursor-pointer"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={style.uppercase}
                onChange={(e) => onChangeStyle({ uppercase: e.target.checked })}
                className="accent-cyan-400"
              />
              ALL CAPS
            </label>

            <label
              title="Smooth CapCut spring-in scale animation on export (requires libass / ffmpeg-full)"
              className="flex items-center gap-2 text-emerald-300 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={style.animate_pop !== false}
                onChange={(e) => onChangeStyle({ animate_pop: e.target.checked })}
                className="accent-emerald-400"
              />
              <span className="flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> Pop-In Motion
              </span>
            </label>
          </div>
        </div>
      </div>

      {/* Export SRT / VTT & Add Caption */}
      <div className="flex gap-2">
        <button
          onClick={onAddManualCue}
          className="flex-1 py-1.5 rounded-lg bg-studio-elevated hover:bg-zinc-800 text-zinc-200 border border-studio-border text-xs flex items-center justify-center gap-1"
        >
          <Plus className="w-3.5 h-3.5 text-cyan-400" /> Add Caption
        </button>
        <button
          onClick={() => onDownloadSubtitle('srt')}
          disabled={subtitles.length === 0}
          className="px-3 py-1.5 rounded-lg bg-studio-elevated hover:bg-zinc-800 disabled:opacity-40 text-zinc-200 border border-studio-border text-xs flex items-center gap-1"
        >
          <Download className="w-3.5 h-3.5 text-cyan-400" /> .SRT
        </button>
        <button
          onClick={() => onDownloadSubtitle('vtt')}
          disabled={subtitles.length === 0}
          className="px-3 py-1.5 rounded-lg bg-studio-elevated hover:bg-zinc-800 disabled:opacity-40 text-zinc-200 border border-studio-border text-xs flex items-center gap-1"
        >
          <Download className="w-3.5 h-3.5 text-cyan-400" /> .VTT
        </button>
      </div>

      {/* Editable Caption Cues List */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-zinc-300">
          Caption List ({subtitles.length})
        </div>
        {subtitles.length === 0 ? (
          <div className="p-3 rounded-xl bg-studio-bg border border-studio-border text-[11px] text-zinc-500 text-center">
            No subtitles yet. Go to <strong>Smart Cut</strong> → <strong>Transcribe</strong> or click <strong>Add Caption</strong>.
          </div>
        ) : (
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {subtitles.map((cue) => {
              const isActive = currentTime >= cue.start && currentTime <= cue.end;
              return (
                <div
                  key={cue.id}
                  className={`p-2 rounded-lg border transition ${
                    isActive
                      ? 'bg-cyan-400/10 border-cyan-400/50'
                      : 'bg-studio-bg border-studio-border'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <button
                      onClick={() => onSeek(cue.start)}
                      className="text-[10px] font-mono text-cyan-400 hover:underline"
                    >
                      {formatTime(cue.start, true)} → {formatTime(cue.end, true)}
                    </button>
                    <button
                      onClick={() => onDeleteCue(cue.id)}
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={cue.text}
                    onChange={(e) => onUpdateCueText(cue.id, e.target.value)}
                    className="w-full bg-studio-panel border border-studio-border rounded px-2 py-1 text-xs text-zinc-100"
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
