from __future__ import annotations

import importlib.util
import subprocess
from pathlib import Path
from typing import Optional

from services.job_manager import job_manager

HAS_NOISEREDUCE = (
    importlib.util.find_spec("noisereduce") is not None
    and importlib.util.find_spec("scipy") is not None
    and importlib.util.find_spec("numpy") is not None
)


def isolate_voice_studio(
    input_video: Path,
    out_wav: Path,
    ffmpeg_bin: str = "ffmpeg",
    strength: float = 0.75,
    job_id: Optional[str] = None,
) -> Optional[Path]:
    """
    Extracts audio from input_video and applies non-stationary spectral gating via
    `noisereduce` (100% free open-source Python + SciPy) to strip room hum, AC, and
    kitchen noise far more naturally than FFmpeg afftdn.
    """
    if not HAS_NOISEREDUCE:
        return None

    import noisereduce as nr  # type: ignore
    import numpy as np  # type: ignore
    from scipy.io import wavfile  # type: ignore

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
        job_manager.update(
            job_id,
            stage="Studio Voice Isolation",
            message="Removing background noise (spectral gate)...",
        )
        rate, data = wavfile.read(str(raw_wav))
        if data.size == 0:
            return None

        audio_f32 = data.astype(np.float32) / 32768.0
        prop = max(0.15, min(0.98, float(strength)))

        # Non-stationary adaptive noise reduction preserves natural voice timbre
        reduced = nr.reduce_noise(
            y=audio_f32,
            sr=rate,
            stationary=False,
            prop_decrease=prop,
            n_fft=2048,
        )
        reduced = np.clip(reduced, -1.0, 1.0)
        wavfile.write(str(out_wav), rate, (reduced * 32767.0).astype(np.int16))
        return out_wav
    finally:
        raw_wav.unlink(missing_ok=True)
