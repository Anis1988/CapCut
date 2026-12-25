import React, { useEffect, useRef } from 'react';
import { SpeedRampSegment, VoiceoverTrack } from '../api/studioExtras';
import { AudioSettings } from '../types/editor';

interface LiveAudioMixerProps {
  projectId: string | null;
  videoRef: React.RefObject<HTMLVideoElement>;
  isPlaying: boolean;
  audio: AudioSettings;
  voiceoverTracks: VoiceoverTrack[];
  speedRamps: SpeedRampSegment[];
}

/**
 * Headless real-time audio synchronizer that plays uploaded Background Music
 * and recorded Voiceover tracks in lockstep with the main <video> preview.
 */
export const LiveAudioMixer: React.FC<LiveAudioMixerProps> = ({
  projectId,
  videoRef,
  isPlaying,
  audio,
  voiceoverTracks,
  speedRamps,
}) => {
  const musicElRef = useRef<HTMLAudioElement | null>(null);
  const voElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const originalMutedByMixerRef = useRef(false);

  const musicUrl =
    projectId && audio.music_filename
      ? `/media/${encodeURIComponent(projectId)}/${encodeURIComponent(audio.music_filename)}`
      : null;

  // Manage background music element lifecycle
  useEffect(() => {
    if (!musicUrl) {
      if (musicElRef.current) {
        musicElRef.current.pause();
        musicElRef.current.src = '';
        musicElRef.current = null;
      }
      return;
    }
    const el = new Audio(musicUrl);
    el.loop = true;
    el.preload = 'auto';
    musicElRef.current = el;
    return () => {
      el.pause();
      el.src = '';
      if (musicElRef.current === el) musicElRef.current = null;
    };
  }, [musicUrl]);

  // Manage voiceover <audio> elements lifecycle
  useEffect(() => {
    const map = voElsRef.current;
    const activeIds = new Set(voiceoverTracks.map((v) => v.id));

    for (const [id, el] of map.entries()) {
      if (!activeIds.has(id)) {
        el.pause();
        el.src = '';
        map.delete(id);
      }
    }

    for (const vo of voiceoverTracks) {
      const existing = map.get(vo.id);
      if (!existing || existing.dataset.url !== vo.url) {
        if (existing) {
          existing.pause();
          existing.src = '';
        }
        const el = new Audio(vo.url);
        el.preload = 'auto';
        el.dataset.url = vo.url;
        map.set(vo.id, el);
      }
    }
  }, [voiceoverTracks]);

  // Cleanup all audio on unmount
  useEffect(() => {
    return () => {
      if (musicElRef.current) {
        musicElRef.current.pause();
        musicElRef.current.src = '';
        musicElRef.current = null;
      }
      for (const el of voElsRef.current.values()) {
        el.pause();
        el.src = '';
      }
      voElsRef.current.clear();
    };
  }, []);

  // Sync play/pause, seek drift, volume, ducking, and mute_original at ~15Hz while playing
  useEffect(() => {
    const syncOnce = () => {
      const vid = videoRef.current;
      if (!vid) return;

      const t = vid.currentTime || 0;
      const playing = !vid.paused && !vid.ended;
      const anyMuteOriginal = voiceoverTracks.some((v) => v.enabled && v.mute_original);

      // Respect mute_original during preview playback
      if (anyMuteOriginal && !vid.muted) {
        vid.muted = true;
        originalMutedByMixerRef.current = true;
      } else if (!anyMuteOriginal && originalMutedByMixerRef.current) {
        vid.muted = false;
        originalMutedByMixerRef.current = false;
      }

      // Check if any enabled voiceover is currently speaking at time t
      let voSpeakingNow = false;
      for (const vo of voiceoverTracks) {
        const el = voElsRef.current.get(vo.id);
        if (!el) continue;

        const dur = Math.max(0.1, vo.duration || (Number.isFinite(el.duration) ? el.duration : 0));
        const inRange = vo.enabled && t >= vo.start_time - 0.04 && t < vo.start_time + dur - 0.04;
        if (inRange) voSpeakingNow = true;

        if (playing && inRange) {
          const targetOffset = Math.max(0, t - vo.start_time);
          if (Math.abs(el.currentTime - targetOffset) > 0.22) {
            try {
              el.currentTime = targetOffset;
            } catch {
              // ignore if metadata not yet ready
            }
          }
          el.volume = Math.max(0, Math.min(1, vo.volume));
          if (el.paused) {
            el.play().catch(() => {});
          }
        } else if (!el.paused) {
          el.pause();
        }
      }

      // Sync Background Music
      const bgm = musicElRef.current;
      if (bgm) {
        if (playing) {
          const inMutedRamp = speedRamps.some(
            (r) => r.enabled && r.mute_audio && t >= r.start && t <= r.end,
          );
          const speechActive = voSpeakingNow || (!anyMuteOriginal && !inMutedRamp && audio.volume > 0.05);
          const duckFactor = audio.music_ducking && speechActive ? 0.55 : 1.0;
          bgm.volume = Math.max(0, Math.min(1, audio.music_volume * duckFactor));

          if (Number.isFinite(bgm.duration) && bgm.duration > 0.5) {
            const desired = t % bgm.duration;
            if (Math.abs(bgm.currentTime - desired) > 0.35) {
              try {
                bgm.currentTime = desired;
              } catch {
                // ignore
              }
            }
          }
          if (bgm.paused) {
            bgm.play().catch(() => {});
          }
        } else if (!bgm.paused) {
          bgm.pause();
        }
      }
    };

    syncOnce();
    if (!isPlaying) return;
    const id = window.setInterval(syncOnce, 75);
    return () => window.clearInterval(id);
  }, [isPlaying, videoRef, audio, voiceoverTracks, speedRamps]);

  return null;
};
