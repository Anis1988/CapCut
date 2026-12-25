import React, { useRef } from 'react';
import { Loader2, Mic2, Music, Sparkles, Trash2, Upload, Volume2 } from 'lucide-react';
import { AudioSettings } from '../types/editor';

interface AudioTabProps {
  hasProject: boolean;
  noisereduceAvailable: boolean;
  deepfilterAvailable: boolean;
  audio: AudioSettings;
  uploadingMusic: boolean;
  onChange: (patch: Partial<AudioSettings>) => void;
  onUploadMusic: (file: File) => void;
}

export const AudioTab: React.FC<AudioTabProps> = ({
  hasProject,
  noisereduceAvailable,
  deepfilterAvailable,
  audio,
  uploadingMusic,
  onChange,
  onUploadMusic,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video to master voice audio (isolation, broadcast EQ, two-pass linear loudness) and auto-duck background music.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      {/* Broadcast Voice Mastering */}
      <div className="p-3 rounded-xl bg-studio-bg border border-studio-border space-y-3">
        <div className="text-xs font-semibold text-white flex items-center gap-1.5">
          <Volume2 className="w-3.5 h-3.5 text-cyan-400" />
          Broadcast Voice Mastering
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

        {/* Voice Isolation */}
        <label className="flex items-start justify-between gap-2 cursor-pointer pt-1">
          <div>
            <div className="text-xs text-zinc-200 flex items-center gap-1.5">
              Voice Isolation & Denoise
              {deepfilterAvailable ? (
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  DeepFilterNet
                </span>
              ) : noisereduceAvailable ? (
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Spectral Gate
                </span>
              ) : null}
            </div>
            <div className="text-[10px] text-zinc-500">
              Strips kitchen noise, AC hum & fan hiss naturally
            </div>
          </div>
          <input
            type="checkbox"
            checked={audio.denoise}
            onChange={(e) => onChange({ denoise: e.target.checked })}
            className="mt-1 accent-cyan-400"
          />
        </label>

        {audio.denoise && (
          <div className="space-y-2 p-2.5 rounded-lg bg-studio-panel border border-studio-border text-[11px]">
            <div className="grid grid-cols-3 gap-1">
              <button
                onClick={() => onChange({ denoise_mode: 'neural' })}
                disabled={!deepfilterAvailable}
                title={
                  deepfilterAvailable
                    ? 'DeepFilterNet neural speech restoration'
                    : 'Install deepfilternet CLI to unlock neural mode'
                }
                className={`py-1 rounded border text-[10px] font-medium disabled:opacity-35 ${
                  audio.denoise_mode === 'neural' && deepfilterAvailable
                    ? 'bg-emerald-500/15 border-emerald-400 text-emerald-200'
                    : 'bg-studio-bg border-studio-border text-zinc-400'
                }`}
              >
                Neural AI
              </button>
              <button
                onClick={() => onChange({ denoise_mode: 'studio' })}
                disabled={!noisereduceAvailable}
                className={`py-1 rounded border text-[10px] font-medium disabled:opacity-35 flex items-center justify-center gap-0.5 ${
                  audio.denoise_mode === 'studio' && noisereduceAvailable
                    ? 'bg-emerald-500/15 border-emerald-400 text-emerald-200'
                    : 'bg-studio-bg border-studio-border text-zinc-400'
                }`}
              >
                <Sparkles className="w-2.5 h-2.5" /> Studio Gate
              </button>
              <button
                onClick={() => onChange({ denoise_mode: 'ffmpeg' })}
                className={`py-1 rounded border text-[10px] font-medium ${
                  audio.denoise_mode === 'ffmpeg' || (!noisereduceAvailable && !deepfilterAvailable)
                    ? 'bg-cyan-400/15 border-cyan-400 text-cyan-200'
                    : 'bg-studio-bg border-studio-border text-zinc-400'
                }`}
              >
                Fast FFmpeg
              </button>
            </div>
            {audio.denoise_mode === 'studio' && noisereduceAvailable && (
              <div>
                <div className="flex justify-between text-zinc-400 mb-0.5">
                  <span>Isolation Strength</span>
                  <span className="font-mono text-zinc-200">
                    {Math.round(audio.denoise_strength * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={0.95}
                  step={0.05}
                  value={audio.denoise_strength}
                  onChange={(e) => onChange({ denoise_strength: parseFloat(e.target.value) })}
                  className="w-full h-1.5"
                />
              </div>
            )}
          </div>
        )}

        {/* Broadcast Vocal Polish EQ + Compression */}
        <label className="flex items-start justify-between gap-2 cursor-pointer pt-1 border-t border-studio-border">
          <div>
            <div className="text-xs text-zinc-200 font-medium flex items-center gap-1.5">
              <Mic2 className="w-3 h-3 text-amber-400" />
              Broadcast Vocal Polish
            </div>
            <div className="text-[10px] text-zinc-500">
              80Hz rumble cut, clarity EQ, soft vocal compressor & true-peak limiter
            </div>
          </div>
          <input
            type="checkbox"
            checked={audio.vocal_polish}
            onChange={(e) => onChange({ vocal_polish: e.target.checked })}
            className="mt-1 accent-cyan-400"
          />
        </label>

        {/* Two-Pass Linear Loudness Normalization */}
        <div className="pt-1 border-t border-studio-border space-y-2">
          <label className="flex items-start justify-between gap-2 cursor-pointer">
            <div>
              <div className="text-xs text-zinc-200 font-medium">Loudness Normalization</div>
              <div className="text-[10px] text-zinc-500">
                Locks final speech to {audio.target_lufs} LUFS broadcast level
              </div>
            </div>
            <input
              type="checkbox"
              checked={audio.normalize}
              onChange={(e) => onChange({ normalize: e.target.checked })}
              className="mt-1 accent-cyan-400"
            />
          </label>
          {audio.normalize && (
            <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-studio-panel border border-studio-border text-[11px] text-zinc-300 cursor-pointer">
              <span>Two-Pass Linear Mode (No background pumping)</span>
              <input
                type="checkbox"
                checked={audio.two_pass_loudnorm}
                onChange={(e) => onChange({ two_pass_loudnorm: e.target.checked })}
                className="accent-emerald-400"
              />
            </label>
          )}
        </div>
      </div>

      {/* Background Music Track + Auto-Ducking */}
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

            <label className="flex items-start justify-between gap-2 p-2 rounded-lg bg-studio-panel border border-studio-border cursor-pointer">
              <div>
                <div className="text-[11px] font-medium text-emerald-300">Auto-Duck Music Under Speech</div>
                <div className="text-[10px] text-zinc-500">
                  Smoothly lowers music while you talk (`sidechaincompress`)
                </div>
              </div>
              <input
                type="checkbox"
                checked={audio.music_ducking}
                onChange={(e) => onChange({ music_ducking: e.target.checked })}
                className="mt-0.5 accent-emerald-400"
              />
            </label>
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
