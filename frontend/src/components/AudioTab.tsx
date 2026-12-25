import React, { useEffect, useRef, useState } from 'react';
import {
  Loader2,
  Mic,
  Mic2,
  Music,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { VoiceoverTrack } from '../api/studioExtras';
import { AudioSettings } from '../types/editor';
import { formatTime } from '../utils/time';

interface AudioTabProps {
  hasProject: boolean;
  currentTime: number;
  noisereduceAvailable: boolean;
  deepfilterAvailable: boolean;
  audio: AudioSettings;
  uploadingMusic: boolean;
  voiceoverTracks: VoiceoverTrack[];
  transcribingVoId: string | null;
  onChange: (patch: Partial<AudioSettings>) => void;
  onUploadMusic: (file: File) => void;
  onSaveVoiceover: (blob: Blob, startTime: number) => Promise<void>;
  onUpdateVoiceover: (id: string, patch: Partial<VoiceoverTrack>) => void;
  onDeleteVoiceover: (id: string) => void;
  onTranscribeVoiceover: (track: VoiceoverTrack) => void;
  onStartVoiceoverPlayback: (muteVideoSpeakers: boolean) => void;
  onStopVoiceoverPlayback: () => void;
}

export const AudioTab: React.FC<AudioTabProps> = ({
  hasProject,
  currentTime,
  noisereduceAvailable,
  deepfilterAvailable,
  audio,
  uploadingMusic,
  voiceoverTracks,
  transcribingVoId,
  onChange,
  onUploadMusic,
  onSaveVoiceover,
  onUpdateVoiceover,
  onDeleteVoiceover,
  onTranscribeVoiceover,
  onStartVoiceoverPlayback,
  onStopVoiceoverPlayback,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startTimeRef = useRef<number>(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [savingVo, setSavingVo] = useState(false);
  const [recElapsed, setRecElapsed] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [playWhileRec, setPlayWhileRec] = useState(true);
  const [muteSpeakersWhileRec, setMuteSpeakersWhileRec] = useState(true);
  const [micError, setMicError] = useState<string | null>(null);

  const cleanupMic = () => {
    if (meterRafRef.current) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = 0;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setMicLevel(0);
  };

  useEffect(() => {
    return () => {
      cleanupMic();
    };
  }, []);

  if (!hasProject) {
    return (
      <div className="p-4 text-xs text-zinc-400">
        Upload a video to record voiceovers, master voice audio (isolation, broadcast EQ, two-pass linear loudness), and auto-duck background music.
      </div>
    );
  }

  const startRecording = async () => {
    if (isRecording || savingVo) return;
    setMicError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicError('Microphone recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      startTimeRef.current = Number(currentTime.toFixed(2));

      // Live mic level meter
      try {
        const ctx = new window.AudioContext();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const pollLevel = () => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          setMicLevel(Math.min(100, Math.round(rms * 280)));
          meterRafRef.current = window.requestAnimationFrame(pollLevel);
        };
        meterRafRef.current = window.requestAnimationFrame(pollLevel);
      } catch {
        // Non-fatal if AudioContext is unavailable
      }

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const startedAt = startTimeRef.current;
        cleanupMic();
        setIsRecording(false);
        onStopVoiceoverPlayback();
        if (blob.size < 200) return;

        setSavingVo(true);
        try {
          await onSaveVoiceover(blob, startedAt);
        } catch (err) {
          setMicError(err instanceof Error ? err.message : 'Failed to save voiceover.');
        } finally {
          setSavingVo(false);
        }
      };

      recorder.start(250);
      setIsRecording(true);
      setRecElapsed(0);
      const startedWall = Date.now();
      timerRef.current = window.setInterval(() => {
        setRecElapsed((Date.now() - startedWall) / 1000);
      }, 100);

      if (playWhileRec) {
        onStartVoiceoverPlayback(muteSpeakersWhileRec);
      }
    } catch (err) {
      cleanupMic();
      setMicError(
        err instanceof Error
          ? `Microphone permission needed: ${err.message}`
          : 'Could not access microphone.',
      );
    }
  };

  const stopRecording = () => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      cleanupMic();
      setIsRecording(false);
      onStopVoiceoverPlayback();
    }
  };

  return (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      {/* Built-In Voiceover Recorder */}
      <div className="p-3 rounded-xl bg-studio-bg border border-rose-500/35 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Mic className="w-3.5 h-3.5 text-rose-400" />
            Voiceover Recorder ({voiceoverTracks.length})
          </div>
          <span className="text-[10px] font-mono text-zinc-400">
            Starts at {formatTime(currentTime, true)}
          </span>
        </div>

        <p className="text-[10px] text-zinc-400 leading-relaxed">
          Narrate right over silent GRWM makeup clips or nursing study vlogs. Your voice automatically gets Vocal Polish, Auto-Duck Music, and optional Auto-Captions.
        </p>

        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
          <label className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-studio-panel border border-studio-border text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={playWhileRec}
              disabled={isRecording}
              onChange={(e) => setPlayWhileRec(e.target.checked)}
              className="accent-rose-400"
            />
            Play video while recording
          </label>
          <label className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-studio-panel border border-studio-border text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={muteSpeakersWhileRec}
              disabled={isRecording || !playWhileRec}
              onChange={(e) => setMuteSpeakersWhileRec(e.target.checked)}
              className="accent-rose-400"
            />
            Mute speakers (no echo)
          </label>
        </div>

        {isRecording ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-rose-300 font-semibold flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                Recording Voiceover...
              </span>
              <span className="font-mono text-white font-semibold">{formatTime(recElapsed, true)}</span>
            </div>
            <div className="w-full h-2 rounded-full bg-studio-panel overflow-hidden border border-studio-border">
              <div
                style={{ width: `${Math.max(4, micLevel)}%` }}
                className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-500 transition-all duration-75"
              />
            </div>
            <button
              onClick={stopRecording}
              className="w-full py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-semibold text-xs flex items-center justify-center gap-1.5 shadow transition"
            >
              <Square className="w-3.5 h-3.5 fill-current" /> Stop &amp; Save Voiceover
            </button>
          </div>
        ) : (
          <button
            onClick={startRecording}
            disabled={savingVo}
            className="w-full py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-50 text-rose-200 border border-rose-500/45 font-semibold text-xs flex items-center justify-center gap-1.5 transition"
          >
            {savingVo ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Processing 48kHz Voiceover...
              </>
            ) : (
              <>
                <Mic className="w-3.5 h-3.5 text-rose-400" /> Record Voiceover from {formatTime(currentTime)}
              </>
            )}
          </button>
        )}

        {micError && (
          <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-500/35 text-[10px] text-rose-200">
            {micError}
          </div>
        )}

        {voiceoverTracks.length > 0 && (
          <div className="space-y-2 pt-1">
            {voiceoverTracks.map((vo) => (
              <div
                key={vo.id}
                className="p-2.5 rounded-lg bg-studio-panel border border-studio-border space-y-2 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 font-semibold text-zinc-100 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={vo.enabled}
                      onChange={(e) => onUpdateVoiceover(vo.id, { enabled: e.target.checked })}
                      className="accent-rose-400"
                    />
                    <span className="truncate">{vo.label}</span>
                    <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                      ({vo.duration.toFixed(1)}s)
                    </span>
                  </label>
                  <button
                    onClick={() => onDeleteVoiceover(vo.id)}
                    className="text-zinc-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <audio src={vo.url} controls className="w-full h-7" />

                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span className="font-mono">Starts at {formatTime(vo.start_time, true)}</span>
                  <button
                    onClick={() =>
                      onUpdateVoiceover(vo.id, { start_time: Number(currentTime.toFixed(2)) })
                    }
                    className="px-1.5 py-0.5 rounded bg-studio-bg border border-studio-border hover:border-cyan-400 text-zinc-300"
                  >
                    Move to Playhead
                  </button>
                </div>

                <div>
                  <div className="flex justify-between text-[10px] text-zinc-400 mb-0.5">
                    <span>Voiceover Volume</span>
                    <span className="font-mono text-zinc-200">{Math.round(vo.volume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={2.0}
                    step={0.05}
                    value={vo.volume}
                    onChange={(e) =>
                      onUpdateVoiceover(vo.id, { volume: parseFloat(e.target.value) })
                    }
                    className="w-full h-1.5"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <label className="flex items-center gap-1.5 text-[10px] text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={vo.mute_original}
                      onChange={(e) =>
                        onUpdateVoiceover(vo.id, { mute_original: e.target.checked })
                      }
                      className="accent-cyan-400"
                    />
                    Replace original audio
                  </label>
                  <button
                    onClick={() => onTranscribeVoiceover(vo)}
                    disabled={transcribingVoId !== null}
                    className="px-2 py-1 rounded-md bg-cyan-400/15 hover:bg-cyan-400/25 disabled:opacity-45 text-cyan-200 border border-cyan-400/40 text-[10px] font-semibold flex items-center gap-1"
                  >
                    {transcribingVoId === vo.id ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Subtitles className="w-3 h-3" />
                    )}
                    Auto-Captions
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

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
              Voice Isolation &amp; Denoise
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
              Strips kitchen noise, AC hum &amp; fan hiss naturally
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
                Fast FFT
              </button>
            </div>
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
                max={1}
                step={0.05}
                value={audio.denoise_strength}
                onChange={(e) => onChange({ denoise_strength: parseFloat(e.target.value) })}
                className="w-full h-1.5"
              />
            </div>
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
              80Hz rumble cut, clarity EQ, soft vocal compressor &amp; true-peak limiter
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
                <span className="font-mono text-zinc-200">
                  {Math.round(audio.music_volume * 100)}%
                </span>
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
                <div className="text-[11px] font-medium text-emerald-300">
                  Auto-Duck Music Under Speech
                </div>
                <div className="text-[10px] text-zinc-500">
                  Smoothly lowers music while you or your voiceover talk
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
