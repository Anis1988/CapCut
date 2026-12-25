from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


class TimeRange(BaseModel):
    start: float = Field(..., ge=0.0)
    end: float = Field(..., ge=0.0)


class NormPoint(BaseModel):
    x: float = Field(..., ge=0.0, le=1.0)
    y: float = Field(..., ge=0.0, le=1.0)


class RemovalRegion(BaseModel):
    id: str
    label: str = "Object"
    tool: Literal["lasso", "brush", "box"] = "lasso"
    points: list[NormPoint] = Field(default_factory=list)
    brush_size: float = 0.04
    start: float = 0.0
    end: number if False else float = 0.0
    method: Literal["lama", "inpaint", "blur", "delogo"] = "lama"
    track_motion: bool = False
    clean_plate: bool = False
    temporal_stabilize: bool = True
    smart_silhouette: bool = False
    anchor_time: float = 0.0
    enabled: bool = True


class MakeupSettings(BaseModel):
    enabled: bool = False
    preset: Literal["custom", "natural", "soft_glam", "studio", "bold_lip"] = "natural"
    skin_smooth: float = Field(default=0.45, ge=0.0, le=1.0)
    lip_intensity: float = Field(default=0.35, ge=0.0, le=1.0)
    lip_color: str = "#C94A5A"
    blush_intensity: float = Field(default=0.25, ge=0.0, le=1.0)
    blush_color: str = "#E87A86"
    eye_brighten: float = Field(default=0.25, ge=0.0, le=1.0)


class BackgroundEffectSettings(BaseModel):
    mode: Literal["none", "bokeh", "bw_bg", "studio_dim", "neon_aura", "color_bg"] = "none"
    blur_strength: float = Field(default=0.6, ge=0.1, le=1.0)
    bg_color: str = "#111827"
    aura_color: str = "#22D3EE"


class ParticleEffectSettings(BaseModel):
    effect: Literal["none", "sparkles", "bokeh_orbs", "hearts", "confetti", "snow"] = "none"
    density: float = Field(default=0.5, ge=0.1, le=1.0)
    behind_person: bool = False
    seed: int = 42


class StudioEffectItem(BaseModel):
    id: str
    type: Literal[
        "gaussian_blur",
        "motion_blur",
        "glow",
        "glitch",
        "camera_shake",
        "rgb_split",
        "chromatic_aberration",
        "film_grain",
        "vhs",
        "zoom_pulse",
        "light_leak",
    ]
    label: str = "Effect"
    enabled: bool = True
    intensity: float = Field(default=0.65, ge=0.0, le=1.0)
    speed: float = Field(default=1.0, ge=0.2, le=3.0)
    start: float = Field(default=0.0, ge=0.0)
    end: float = Field(default=0.0, ge=0.0)


class VideoFxSettings(BaseModel):
    makeup: MakeupSettings = Field(default_factory=MakeupSettings)
    background: BackgroundEffectSettings = Field(default_factory=BackgroundEffectSettings)
    particles: ParticleEffectSettings = Field(default_factory=ParticleEffectSettings)
    studio_effects: list[StudioEffectItem] = Field(default_factory=list)


class WordToken(BaseModel):
    id: str
    text: str
    start: float
    end: float
    probability: float = 1.0
    is_filler: bool = False
    is_retake: bool = False
    deleted: bool = False


class SilenceGap(BaseModel):
    id: str
    start: number if False else float
    end: float
    duration: float
    cut_start: float
    cut_end: float
    deleted: bool = False


class RetakeGroup(BaseModel):
    id: str
    start: float
    end: float
    word_ids: list[str]
    take_text: str
    kept_text: str
    similarity: float
    reason: str
    deleted: bool = False


class HighlightClip(BaseModel):
    id: str
    rank: int
    title: str
    start: float
    end: float
    duration: float
    score: int
    reasons: list[str] = Field(default_factory=list)
    preview_text: str = ""


class SubtitleCue(BaseModel):
    id: str
    start: float
    end: number if False else float
    text: str
    words: list[WordToken] = Field(default_factory=list)


class SubtitleStyle(BaseModel):
    enabled: bool = True
    preset: Literal["hormozi", "karaoke", "classic", "minimal", "neon"] = "hormozi"
    font_name: str = "Arial"
    font_size: int = 56
    primary_color: str = "#FFFFFF"
    highlight_color: str = "#FACC15"
    outline_color: str = "#000000"
    outline_width: int = 4
    position_y: int = 78
    uppercase: bool = True
    max_words_per_line: int = 4
    animate_pop: bool = True


class VideoAdjustments(BaseModel):
    brightness: float = 0.0
    contrast: float = 1.0
    saturation: float = 1.0
    preset: Literal["none", "cinematic", "vibrant", "bw", "warm", "cool"] = "none"
    speed: float = 1.0
    aspect_ratio: Literal["original", "16:9", "9:16", "1:1", "4:5"] = "original"
    reframe_mode: Literal["crop", "blur", "fit", "smart"] = "crop"
    fade_in: float = 0.0
    fade_out: float = 0.0
    cut_style: Literal["seamless", "dissolve", "hard"] = "seamless"
    cut_crossfade_ms: int = 50
    min_keep_duration: float = 0.25
    use_hardware_encoding: bool = True
    quality_tier: Literal["balanced", "high", "master"] = "high"
    video_codec: Literal["h264", "hevc_10bit", "prores"] = "h264"
    audio_bitrate: Literal["192k", "256k", "320k"] = "256k"
    high_precision_ai: bool = False
    hdr_mode: Literal["auto_tonemap", "preserve_hdr", "off"] = "auto_tonemap"
    detail_enhance: bool = False
    auto_punch_in: bool = False
    punch_in_scale: float = Field(default=1.06, ge=1.02, le=1.2)
    export_preset: Literal["custom", "tiktok", "reels", "shorts", "youtube_hd", "youtube_4k", "square"] = "custom"


class AudioSettings(BaseModel):
    volume: number if False else float = 1.0
    denoise: bool = False
    denoise_mode: Literal["neural", "studio", "ffmpeg"] = "studio"
    denoise_strength: float = 0.75
    vocal_polish: bool = False
    normalize: bool = False
    two_pass_loudnorm: bool = True
    target_lufs: float = -16.0
    music_filename: Optional[str] = None
    music_volume: float = 0.2
    music_ducking: bool = True


class ReframeKeyframe(BaseModel):
    t: float
    x: float
    y: float
    source: Literal["face", "motion", "center"] = "center"


class ProjectMetadata(BaseModel):
    project_id: str
    filename: str
    video_url: str
    duration: float
    width: int
    height: int
    fps: float
    has_audio: bool
    size_bytes: int
    waveform: list[float]
    thumbnails: list[str]
    video_codec: str = ""
    audio_codec: str = ""
    pix_fmt: str = ""
    color_transfer: str = ""
    color_primaries: str = ""
    color_space: str = ""
    is_hdr: bool = False
    preview_transcoded: bool = False
    preview_note: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class ProjectSummary(BaseModel):
    project_id: str
    filename: str
    duration: float
    width: int
    height: int
    thumbnail: Optional[str] = None
    disk_bytes: int = 0
    has_saved_state: bool = False
    updated_at: Optional[str] = None


class ProjectStatePayload(BaseModel):
    state: dict[str, Any] = Field(default_factory=dict)


class TranscribeRequest(BaseModel):
    language: Optional[str] = None
    model_size: Literal["tiny", "base", "small", "medium", "large-v3-turbo", "large-v3"] = "large-v3-turbo"
    engine: Literal["auto", "parakeet", "mlx", "faster-whisper"] = "auto"
    vad_mode: Literal["silero", "db"] = "silero"
    tight_timestamps: bool = True
    filler_words: list[str] = Field(
        default_factory=lambda: [
            "hmm", "hm", "hein", "euh", "uh", "um", "ah", "er", "erm",
            "mm", "mhm", "ben", "bah", "like", "you know", "du coup",
        ]
    )
    silence_threshold_db: float = -35.0
    min_silence_duration: float = 0.55
    padding_seconds: float = 0.14
    max_words_per_cue: int = 4


class DetectCutsRequest(BaseModel):
    words: list[WordToken] = Field(default_factory=list)
    filler_words: list[str] = Field(default_factory=list)
    vad_mode: Literal["silero", "db"] = "silero"
    silence_threshold_db: float = -35.0
    min_silence_duration: float = 0.55
    padding_seconds: float = 0.14


class TranscribeResponse(BaseModel):
    language: str
    language_probability: float
    engine_used: str = "faster-whisper"
    vad_used: str = "silero"
    timestamps_refined: bool = False
    words: list[WordToken]
    silences: list[SilenceGap]
    retakes: list[RetakeGroup] = Field(default_factory=list)
    subtitles: list[SubtitleCue]
    filler_count: int
    silence_count: int
    retake_count: int = 0
    estimated_time_saved: float


class DetectCutsResponse(BaseModel):
    words: list[WordToken]
    silences: list[SilenceGap]
    retakes: list[RetakeGroup] = Field(default_factory=list)
    vad_used: str = "silero"
    filler_count: int
    silence_count: int
    retake_count: int = 0
    estimated_time_saved: float


class HighlightRequest(BaseModel):
    words: list[WordToken] = Field(default_factory=list)
    silences: list[SilenceGap] = Field(default_factory=list)
    target_duration: float = 45.0
    min_duration: float = 18.0
    max_duration: float = 75.0
    max_clips: int = 5


class HighlightResponse(BaseModel):
    highlights: list[HighlightClip]


class SmartReframeRequest(BaseModel):
    aspect_ratio: Literal["16:9", "9:16", "1:1", "4:5"] = "9:16"
    sample_interval: float = 0.6
    high_precision: bool = False


class SmartReframeResponse(BaseModel):
    keyframes: list[ReframeKeyframe]
    detector_used: str
    face_hits: int


class RemovalPreviewRequest(BaseModel):
    timestamp: float = 0.0
    regions: list[RemovalRegion] = Field(default_factory=list)


class FxPreviewRequest(BaseModel):
    timestamp: float = 0.0
    video_fx: VideoFxSettings = Field(default_factory=VideoFxSettings)


class SplitPlanRequest(BaseModel):
    mode: Literal["duration", "parts"] = "duration"
    target_duration: float = 60.0
    num_parts: int = 4
    smart_snap: bool = True
    snap_window: float = 10.0
    cut_ranges: list[TimeRange] = Field(default_factory=list)
    words: list[WordToken] = Field(default_factory=list)
    silences: list[SilenceGap] = Field(default_factory=list)


class SplitPart(BaseModel):
    id: str
    index: int
    title: str
    start: float
    end: float
    duration: float
    effective_duration: float


class SplitPlanResponse(BaseModel):
    parts: list[SplitPart]
    total_effective_duration: float


class ExportRequest(BaseModel):
    cut_ranges: list[TimeRange] = Field(default_factory=list)
    subtitles: list[SubtitleCue] = Field(default_factory=list)
    subtitle_style: SubtitleStyle = Field(default_factory=SubtitleStyle)
    adjustments: VideoAdjustments = Field(default_factory=VideoAdjustments)
    audio: AudioSettings = Field(default_factory=AudioSettings)
    removal_regions: list[RemovalRegion] = Field(default_factory=list)
    reframe_keyframes: list[ReframeKeyframe] = Field(default_factory=list)
    video_fx: VideoFxSettings = Field(default_factory=VideoFxSettings)
    resolution: Literal["source", "1080p", "720p", "4k"] = "1080p"
    burn_subtitles: bool = True
    output_name: str = "edited_video"


class ExportSplitsRequest(BaseModel):
    parts: list[SplitPart]
    apply_edits: bool = True
    cut_ranges: list[TimeRange] = Field(default_factory=list)
    subtitles: list[SubtitleCue] = Field(default_factory=list)
    subtitle_style: SubtitleStyle = Field(default_factory=SubtitleStyle)
    adjustments: VideoAdjustments = Field(default_factory=VideoAdjustments)
    audio: AudioSettings = Field(default_factory=AudioSettings)
    removal_regions: list[RemovalRegion] = Field(default_factory=list)
    reframe_keyframes: list[ReframeKeyframe] = Field(default_factory=list)
    video_fx: VideoFxSettings = Field(default_factory=VideoFxSettings)
    resolution: Literal["source", "1080p", "720p", "4k"] = "1080p"
    burn_subtitles: bool = True
    parallel_workers: int = Field(default=4, ge=1, le=6)


class SubtitleExportRequest(BaseModel):
    format: Literal["srt", "vtt"] = "srt"
    cut_ranges: list[TimeRange] = Field(default_factory=list)
    subtitles: list[SubtitleCue] = Field(default_factory=list)
    speed: float = 1.0
