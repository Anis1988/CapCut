import React, { useEffect, useRef } from 'react';
import { StudioEffectItem } from '../types/editor';

interface LiveFxCanvasProps {
  videoRef: React.RefObject<HTMLVideoElement>;
  width: number;
  height: number;
  currentTime: number;
  isPlaying: boolean;
  effects: StudioEffectItem[];
}

function isEffectActive(fx: StudioEffectItem, t: number): boolean {
  if (!fx.enabled) return false;
  const start = fx.start || 0;
  const end = fx.end > start ? fx.end : Number.POSITIVE_INFINITY;
  return t >= start && t <= end;
}

function createGrainTile(size = 128): HTMLCanvasElement {
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext('2d');
  if (!tctx) return tile;
  const img = tctx.createImageData(size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.random() > 0.5 ? 255 : 0;
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  tctx.putImageData(img, 0, 0);
  return tile;
}

export const LiveFxCanvas: React.FC<LiveFxCanvasProps> = ({
  videoRef,
  width,
  height,
  currentTime,
  isPlaying,
  effects,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  const grainTileRef = useRef<HTMLCanvasElement | null>(null);
  const ringFramesRef = useRef<HTMLCanvasElement[]>([]);
  const effectsRef = useRef(effects);
  effectsRef.current = effects;

  const activeNow = effects.filter((e) => isEffectActive(e, currentTime));

  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video || width <= 0 || height <= 0) return;

    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    if (!ctx) return;

    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const cw = Math.max(2, Math.round(width * scale));
    const ch = Math.max(2, Math.round(height * scale));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    if (!scratchRef.current) {
      scratchRef.current = document.createElement('canvas');
    }
    const scratch = scratchRef.current;
    if (scratch.width !== cw || scratch.height !== ch) {
      scratch.width = cw;
      scratch.height = ch;
    }
    const sctx = scratch.getContext('2d');
    if (!sctx) return;

    if (!grainTileRef.current) {
      grainTileRef.current = createGrainTile(128);
    }

    let rafId = 0;

    const drawFrame = () => {
      const list = effectsRef.current;
      const t = video.currentTime || 0;
      const active = list.filter((e) => isEffectActive(e, t));
      if (active.length === 0 || video.readyState < 2) {
        ctx.clearRect(0, 0, cw, ch);
        return;
      }

      ctx.save();
      ctx.clearRect(0, 0, cw, ch);

      let tx = 0;
      let ty = 0;
      let zoomScale = 1.0;

      for (const fx of active) {
        const k = Math.max(0, Math.min(1, fx.intensity));
        const spd = fx.speed || 1;
        if (fx.type === 'camera_shake') {
          const amp = k * cw * 0.025;
          tx += Math.sin(t * 39 * spd) * amp;
          ty += Math.cos(t * 47 * spd) * amp * 0.85;
          zoomScale = Math.max(zoomScale, 1.0 + k * 0.06);
        } else if (fx.type === 'zoom_pulse') {
          const wave = 0.5 + 0.5 * Math.sin(t * 4.2 * spd);
          zoomScale = Math.max(zoomScale, 1.0 + wave * k * 0.16);
        } else if (fx.type === 'glitch') {
          const gate = Math.sin(t * 23 * spd);
          if (gate > 0.55) {
            tx += Math.sin(t * 91) * k * cw * 0.03;
          }
        }
      }

      const blurFx = active.find((e) => e.type === 'gaussian_blur' || e.type === 'motion_blur');
      ctx.save();
      ctx.translate(cw / 2 + tx, ch / 2 + ty);
      ctx.scale(zoomScale, zoomScale);
      ctx.translate(-cw / 2, -ch / 2);
      if (blurFx) {
        const px =
          blurFx.type === 'motion_blur'
            ? (0.5 + 0.5 * Math.sin(t * 14 * (blurFx.speed || 1))) * blurFx.intensity * 10
            : blurFx.intensity * 14;
        ctx.filter = `blur(${px.toFixed(1)}px)`;
      }
      ctx.drawImage(video, 0, 0, cw, ch);
      ctx.restore();

      // Small ring buffer for smoother directional motion blur during playback
      const motionBlurFx = active.find((e) => e.type === 'motion_blur');
      if (motionBlurFx && isPlaying) {
        const snap = document.createElement('canvas');
        snap.width = cw;
        snap.height = ch;
        const snapCtx = snap.getContext('2d');
        if (snapCtx) {
          snapCtx.drawImage(video, 0, 0, cw, ch);
          const ring = ringFramesRef.current;
          ring.push(snap);
          const maxBuf = Math.max(2, Math.min(5, Math.round(2 + motionBlurFx.intensity * 3)));
          while (ring.length > maxBuf) ring.shift();
          ctx.save();
          ctx.globalAlpha = 0.18 * motionBlurFx.intensity;
          for (let i = 0; i < ring.length - 1; i++) {
            const drift = (ring.length - 1 - i) * 3;
            ctx.drawImage(ring[i], -drift, 0, cw, ch);
          }
          ctx.restore();
        }
      }

      const rgbFx = active.find((e) => e.type === 'rgb_split' || e.type === 'chromatic_aberration');
      if (rgbFx) {
        const k = rgbFx.intensity;
        const offset = Math.max(2, Math.round(k * cw * (rgbFx.type === 'rgb_split' ? 0.022 : 0.01)));
        sctx.clearRect(0, 0, cw, ch);
        sctx.drawImage(video, 0, 0, cw, ch);
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = 0.35 * k;
        ctx.drawImage(scratch, -offset, 0, cw, ch);
        ctx.drawImage(scratch, offset, Math.round(offset * 0.4), cw, ch);
        ctx.restore();
      }

      const glitchFx = active.find((e) => e.type === 'glitch');
      if (glitchFx) {
        const k = glitchFx.intensity;
        const slices = Math.max(3, Math.round(6 + k * 10));
        ctx.save();
        for (let i = 0; i < slices; i++) {
          const seed = Math.sin(t * 19 * (glitchFx.speed || 1) + i * 17.3);
          if (seed > 0.15) {
            const sy = Math.floor(((Math.abs(Math.sin(i * 91.7 + Math.floor(t * 12))) * ch) % ch));
            const sh = Math.max(2, Math.floor((ch * 0.04) * k));
            const shift = Math.floor(seed * cw * 0.07 * k);
            ctx.drawImage(canvas, 0, sy, cw, sh, shift, sy, cw, sh);
          }
        }
        ctx.restore();
      }

      const glowFx = active.find((e) => e.type === 'glow');
      if (glowFx) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = 0.45 * glowFx.intensity;
        ctx.filter = `blur(${Math.round(10 + glowFx.intensity * 18)}px) brightness(1.25)`;
        ctx.drawImage(video, 0, 0, cw, ch);
        ctx.restore();
      }

      const leakFx = active.find((e) => e.type === 'light_leak');
      if (leakFx) {
        const phase = (t * 0.25 * (leakFx.speed || 1)) % 1;
        const lx = cw * (0.15 + 0.7 * phase);
        const grad = ctx.createRadialGradient(lx, ch * 0.2, 10, lx, ch * 0.2, cw * 0.65);
        grad.addColorStop(0, `rgba(255, 145, 55, ${(0.42 * leakFx.intensity).toFixed(2)})`);
        grad.addColorStop(0.5, `rgba(255, 65, 125, ${(0.18 * leakFx.intensity).toFixed(2)})`);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, cw, ch);
        ctx.restore();
      }

      const vhsFx = active.find((e) => e.type === 'vhs');
      if (vhsFx) {
        ctx.save();
        ctx.fillStyle = `rgba(255, 40, 140, ${(0.08 * vhsFx.intensity).toFixed(2)})`;
        ctx.fillRect(0, 0, cw, ch);
        ctx.fillStyle = `rgba(0, 0, 0, ${(0.22 * vhsFx.intensity).toFixed(2)})`;
        for (let y = 0; y < ch; y += 4) {
          ctx.fillRect(0, y, cw, 1.5);
        }
        const barY = ((t * 140 * (vhsFx.speed || 1)) % (ch + 40)) - 20;
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.12 * vhsFx.intensity).toFixed(2)})`;
        ctx.fillRect(0, barY, cw, 14);
        ctx.restore();
      }

      // Fast tiled grain overlay (zero per-frame fillRect loops)
      const grainFx = active.find((e) => e.type === 'film_grain');
      if (grainFx && grainTileRef.current) {
        const g = grainFx.intensity;
        const tile = grainTileRef.current;
        const ox = -Math.floor((t * 97) % tile.width);
        const oy = -Math.floor((t * 61) % tile.height);
        ctx.save();
        ctx.globalCompositeOperation = 'overlay';
        ctx.globalAlpha = 0.14 * g;
        for (let x = ox; x < cw; x += tile.width) {
          for (let y = oy; y < ch; y += tile.height) {
            ctx.drawImage(tile, x, y);
          }
        }
        ctx.restore();
      }

      ctx.restore();
    };

    const loop = () => {
      drawFrame();
      if (isPlaying) {
        rafId = window.requestAnimationFrame(loop);
      }
    };

    drawFrame();
    if (isPlaying) {
      rafId = window.requestAnimationFrame(loop);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [videoRef, width, height, currentTime, isPlaying, effects]);

  if (activeNow.length === 0) return null;

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 z-[15] w-full h-full pointer-events-none"
    />
  );
};
