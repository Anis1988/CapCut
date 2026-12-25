from __future__ import annotations

import importlib.util
import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Optional

from services.job_manager import job_manager

HAS_NOISEREDUCE = (
    importlib.util.find_spec("noisereduce") is not None
    and importlib.util.find_spec("scipy") is not None
    and importlib.util.find_spec("numpy") is not None
)
HAS_DEEPFILTER = (
    shutil.which("deepFilter") is not None
    or importlib.util.find_spec("df") is not None
)


def _run_deepfilternet(raw_wav: Path, out_wav: Path) -> bool:
    """Runs free open-source DeepFilterNet (CLI or Python API) for neural voice restoration."""
    cli = shutil.which("deepFilter")
    if cli:
        out_dir = out_wav.parent / ".df_out"
        out_dir.mkdir(parents=True, exist_ok=True)
        try:
            res = subprocess.run(
                [cli, str(raw_wav), "-o", str(out_dir)],
                capture_output=True,
                text=True,
                timeout=300,
            )
            produced = next(out_dir.glob("*.wav"), None)
            if res.returncode == 0 and produced and produced.exists():
                shutil.move(str(produced), str(out_wav))
                return True
        except Exception:
            pass
        finally:
            shutil.rmtree(out_dir, ignore_errors=True)

    if importlib.util.find_spec("df") is not None:
        try:
            from df.enhance import enhance, init_df, load_audio, save_audio  # type: ignore

            model, df_state, _ = init_df()
            audio, _ = load_audio(str(raw_wav), sr=df_state.sr())
            enhanced = enhance(model, df_state, audio)
            save_audio(str(out_wav), enhanced, df_state.sr())
            return out_wav.exists()
        except Exception:
            return False

    return False


def isolate_voice_studio(
    input_video: Path,
    out_wav: Path,
    ffmpeg_bin: str = "ffmpeg",
    mode: str = "studio",
    strength: float = 0.75,
    job_id: Optional[str] = None,
) -> Optional[Path]:
    """
    Extracts 48 kHz mono audio and applies either:
      - DeepFilterNet neural voice restoration (`mode="neural"` when installed), or
      - Non-stationary spectral gating via `noisereduce` (`mode="studio"` or fallback).
    """
    if mode == "ffmpeg":
        return None
    if not HAS_NOISEREDUCE and not HAS_DEEPFILTER:
        return None

    raw_wav = out_wav.with_suffix(".raw.wav")
    extract_cmd = [
        ffmpeg_bin,
        "-y",
        "-v", "error",
        "-i", str(input_video),
        "-vn",
        "-sn",
        "-dn",
        "-ac", "1",
        "-ar", "48000",
        "-c:a", "pcm_s16le",
        str(raw_wav),
    ]
    res = subprocess.run(extract_cmd, capture_output=True)
    if res.returncode != 0 or not raw_wav.exists():
        raw_wav.unlink(missing_ok=True)
        return None

    try:
        if mode == "neural" and HAS_DEEPFILTER:
            job_manager.update(
                job_id,
                stage="Neural Voice Restoration (DeepFilterNet)",
                message="Isolating speech & removing room noise...",
            )
            if _run_deepfilternet(raw_wav, out_wav):
                return out_wav

        if not HAS_NOISEREDUCE:
            return None

        import noisereduce as nr  # type: ignore
        import numpy as np  # type: ignore
        from scipy.io import wavfile  # type: ignore

        job_manager.update(
            job_id,
            stage="Studio Voice Isolation",
            message="Removing background noise (adaptive spectral gate)...",
        )
        rate, data = wavfile.read(str(raw_wav))
        if data.size == 0:
            return None

        audio_f32 = data.astype(np.float32) / 32768.0
        prop = max(0.15, min(0.95, float(strength)))

        reduced = nr.reduce_noise(
            y=audio_f32,
            sr=rate,
            stationary=False,
            prop_decrease=prop,
            n_fft=2048,
            time_constant_s=1.5,
        )
        reduced = np.clip(reduced, -1.0, 1.0)
        wavfile.write(str(out_wav), rate, (reduced * 32767.0).astype(np.int16))
        return out_wav
    finally:
        raw_wav.unlink(missing_ok=True)


def build_vocal_polish_filters() -> list[str]:
    """
    Broadcast vocal mastering chain:
      - 80Hz high-pass removes mic bumps & AC rumble
      - Gentle 220Hz mud cut (-1.5dB) & 3.2kHz vocal clarity lift (+2dB)
      - Soft vocal compressor evens out quiet/loud syllables
      - True-peak safety limiter prevents clipping
    """
    return [
        "highpass=f=80",
        "equalizer=f=220:t=q:w=1.2:g=-1.5",
        "equalizer=f=3200:t=q:w=1.2:g=2.0",
        "acompressor=threshold=-20dB:ratio=2.4:attack=10:release=120:makeup=2",
        "alimiter=limit=-1.0dB:attack=5:release=50",
    ]


def build_two_pass_loudnorm_filter(
    audio_source: Path,
    ffmpeg_bin: str = "ffmpeg",
    target_lufs: float = -14.0,
    pre_filters: Optional[list[str]] = None,
    job_id: Optional[str] = None,
) -> str:
    """
    Measures true loudness stats in a fast audio-only pass 1 and returns a transparent
    linear two-pass FFmpeg loudnorm filter (no dynamic gain pumping during pauses).
    Falls back cleanly to single-pass loudnorm on silent or ultra-short clips.
    """
    target_i = max(-24.0, min(-10.0, float(target_lufs)))
    fallback = f"loudnorm=I={target_i:.1f}:TP=-1.5:LRA=11"

    job_manager.update(
        job_id,
        stage="Measuring Broadcast Loudness (Pass 1/2)",
        message=f"Analyzing audio for linear {target_i:.0f} LUFS...",
    )

    chain = list(pre_filters or [])
    chain.append(f"loudnorm=I={target_i:.1f}:TP=-1.5:LRA=11:print_format=json")
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-i", str(audio_source),
        "-vn",
        "-sn",
        "-dn",
        "-af", ",".join(chain),
        "-f", "null",
        "-",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        stderr = proc.stderr or ""
        matches = list(re.finditer(r"\{[\s\S]*?\"input_i\"[\s\S]*?\}", stderr))
        if not matches:
            return fallback
        stats = json.loads(matches[-1].group(0))
        in_i = float(stats["input_i"])
        in_tp = float(stats["input_tp"])
        in_lra = float(stats["input_lra"])
        in_thresh = float(stats["input_thresh"])
        offset = float(stats["target_offset"])

        # Guard against -inf / silent files where linear loudnorm cannot compute a finite gain
        if any(abs(v) > 99.0 or v != v for v in (in_i, in_tp, in_lra, in_thresh, offset)):
            return fallback

        return (
            f"loudnorm=I={target_i:.1f}:TP=-1.5:LRA=11:"
            f"measured_I={in_i:.2f}:measured_TP={in_tp:.2f}:"
            f"measured_LRA={in_lra:.2f}:measured_thresh={in_thresh:.2f}:"
            f"offset={offset:.2f}:linear=true"
        )
    except Exception:
        return fallback
