from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field


class TimeRange(BaseModel):
    start: float = Field(..., ge=0.0)
    end: float = Field(..., ge=0.0)


class WordToken(BaseModel):
    id: str
    text: str
    start: float
    end: float
    probability: float = 1.0
    is_filler: bool = False
    deleted: bool = False


class SilenceGap(BaseModel):
    id: str
    start: float
    end: float
    duration: float
    cut_start: float
    cut_end: float
    deleted: bool = False


class SubtitleCue(BaseModel):
    id: str
    start: float
    end: float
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
    position_y: int = 78  # percentage from top (10-95)
    uppercase: bool = True
    max_words_per_line: int = 4


class VideoAdjustments(BaseModel):
    brightness: float = 0.0  # -0.5 to 0.5
    contrast: float = 1.0    # 0.5 to 2.0
    saturation: float = 1.0  # 0.0 to 2.5
    preset: Literal["none", "cinematic", "vibrant", "bw", "warm", "cool"] = "none"
    speed: float = 1.0       # 0.25 to 4.0
    aspect_ratio: Literal["original", "16:9", "9:16", "1:1", "4:5"] = "original"
    reframe_mode: Literal["crop", "blur", "fit"] = "crop"
    fade_in: float = 0.0     # seconds
    fade_out: float = 0.0    # seconds
    # Natural cut continuation settings
    cut_style: Literal["seamless", "dissolve", "hard"] = "seamless"
    cut_crossfade_ms: int = 50       # 0 to 200 ms audio/video blend at cut joins
    min_keep_duration: float = 0.25  # absorbs tiny glitch slivers shorter than this


class AudioSettings(BaseModel):
    volume: float = 1.0      # 0.0 to 2.0
    denoise: bool = False
    normalize: bool = False
    music_filename: Optional[str] = None
    music_volume: float = 0.2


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
    preview_transcoded: bool = False
    preview_note: Optional[str] = None


class TranscribeRequest(BaseModel):
    language: Optional[str] = None  # None = auto-detect, or "en", "fr", "ar", etc.
    model_size: Literal["tiny", "base", "small", "medium"] = "base"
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
    silence_threshold_db: float = -35.0
    min_silence_duration: float = 0.55
    padding_seconds: float = 0.14


class TranscribeResponse(BaseModel):
    language: str
    language_probability: float
    words: list[WordToken]
    silences: list[SilenceGap]
    subtitles: list[SubtitleCue]
    filler_count: int
    silence_count: int
    estimated_time_saved: float


class DetectCutsResponse(BaseModel):
    words: list[WordToken]
    silences: list[SilenceGap]
    filler_count: int
    silence_count: int
    estimated_time_saved: float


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
    resolution: Literal["source", "1080p", "720p", "4k"] = "1080p"
    burn_subtitles: bool = True


class SubtitleExportRequest(BaseModel):
    format: Literal["srt", "vtt"] = "srt"
    cut_ranges: list[TimeRange] = Field(default_factory=list)
    subtitles: list[SubtitleCue] = Field(default_factory=list)
    speed: float = 1.0
