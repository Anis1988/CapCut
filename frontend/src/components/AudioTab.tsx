import React, { useRef } from 'react';
import { Loader2, Music, Trash2, Upload, Volume2 } from 'lucide-react';
import { AudioSettings } from '../types/editor';

interface AudioTabProps {
  hasProject: boolean;
  audio: AudioSettings;
  uploadingMusic: boolean;
  onChange: (patch: Partial<AudioSettings>) => void;
  onUploadMusic: (file: File) => void;
}

export const AudioTab: React.FC<AudioTabProps> = ({
  hasProject,
  audio,
  uploadingMusic,
  onChange,
  onUploadMusic,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video to enhance voice audio and mix background music.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      {/* Main Voice Controls */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <Volume2 className="w-3.5 h-3.5 text-cyan-400" />
          Voice & Enhancement
        </div>

        <div className="text-[11px]">
          <div className="flex justify-between text-zinc-400 mb-0.5">
            <span>Original Audio Volume</span>
            <span className="font-mono text-zinc-200">{Math.round(audio.volume * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={audio.volume}
            onChange={(e) => onChange({ volume: parseFloat(e.target.value) })}
            className="w-full h-1.5"
          />
        </div>

        <label className="flex items-start justify-between gap-2 cursor-pointer pt-1">
          <div>
            <div className="text-xs text-zinc-200">Voice Noise Reduction</div>
            <div className="text-[10px] text-zinc-500">Removes room hiss & fan hum (FFmpeg afftdn)</div>
          </div>
          <input
            type="checkbox"
            checked={audio.denoise}
            onChange={(e) => onChange({ denoise: e.target.checked })}
            className="mt-1 accent-cyan-400"
          />
        </label>

        <label className="flex items-start justify-between gap-2 cursor-pointer pt-1">
          <div>
            <div className="text-xs text-zinc-200">Loudness Normalization</div>
            <div className="text-[10px] text-zinc-500">Balances speech to -16 LUFS broadcast level</div>
          </div>
          <input
            type="checkbox"
            checked={audio.normalize}
            onChange={(e) => onChange({ normalize: e.target.checked })}
            className="mt-1 accent-cyan-400"
          />
        </label>
      </div>

      {/* Background Music Track */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <Music className="w-3.5 h-3.5 text-cyan-400" />
          Background Music Track
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onUploadMusic(f);
          }}
        />

        {audio.music_filename ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between p-2 rounded-lg bg-studio-panel border border-studio-border text-xs">
              <span className="truncate text-zinc-200">
                {audio.music_original_name || audio.music_filename}
              </span>
              <button
                onClick={() => onChange({ music_filename: null, music_original_name: null })}
                className="text-zinc-500 hover:text-rose-400 ml-2"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="text-[11px]">
              <div className="flex justify-between text-zinc-400 mb-0.5">
                <span>Music Mix Volume</span>
                <span className="font-mono text-zinc-200">{Math.round(audio.music_volume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.02}
                max={1}
                step={0.02}
                value={audio.music_volume}
                onChange={(e) => onChange({ music_volume: parseFloat(e.target.value) })}
                className="w-full h-1.5"
              />
            </div>
          </div>
        ) : (
          <button
            onClick={() => inputRef.current?.click()}
            disabled={uploadingMusic}
            className="w-full py-2.5 rounded-lg border border-dashed border-zinc-700 hover:border-cyan-400 text-xs text-zinc-300 flex items-center justify-center gap-2 transition"
          >
            {uploadingMusic ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-cyan-400" /> Uploading Track...
              </>
            ) : (
              <>
                <Upload className="w-3.5 h-3.5 text-cyan-400" /> Upload MP3 / WAV Music
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
};
