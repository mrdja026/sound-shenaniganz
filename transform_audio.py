"""Rubber Band-backed time stretch and pitch shift for separated stems.

``stretch_ratio`` is the tempo/speed multiplier: 1.2 makes audio 20% faster
and produces ``round(frames / 1.2)`` output frames, matching the matching
plan's target-BPM / source-BPM ratio. Outputs preserve input shape (mono or
frames-by-channels), sample rate, and levels; processing never normalizes or
gains audio. Callers processing every stem of one source song pass the same
``target_frames`` so all processed stems stay frame-aligned.
"""
from __future__ import annotations

import argparse
import json
import math
import operator
from pathlib import Path

import numpy as np
import soundfile as sf
from pedalboard import time_stretch

ENGINE_NAME = "pedalboard-rubberband"
OUTPUT_SUBTYPE = "FLOAT"
TRANSIENT_MODES = ("crisp", "mixed", "smooth")


def _stretch_ratio(value: float) -> float:
    ratio = float(value)
    if not math.isfinite(ratio) or ratio <= 0:
        raise ValueError("stretch_ratio must be a positive finite number")
    return ratio


def _target_frames(value: int) -> int:
    if isinstance(value, bool):
        raise ValueError("target_frames must be a positive integer")
    try:
        frames = operator.index(value)
    except TypeError as error:
        raise ValueError("target_frames must be a positive integer") from error
    if frames <= 0:
        raise ValueError("target_frames must be a positive integer")
    return frames


def expected_frames(frames: int, stretch_ratio: float) -> int:
    """Return the shared output frame count for a stem at ``stretch_ratio``."""
    try:
        input_frames = operator.index(frames)
    except TypeError as error:
        raise ValueError("frames must be a positive integer") from error
    if input_frames <= 0:
        raise ValueError("frames must be a positive integer")
    ratio = _stretch_ratio(stretch_ratio)
    return max(1, math.floor(input_frames / ratio + 0.5))


def _fit_frames(audio: np.ndarray, frames: int) -> np.ndarray:
    if audio.shape[0] > frames:
        return audio[:frames]
    if audio.shape[0] < frames:
        padding = np.zeros((frames - audio.shape[0], audio.shape[1]), dtype=np.float32)
        return np.concatenate((audio, padding), axis=0)
    return audio


def transform_stem(
    samples: np.ndarray,
    sample_rate: int,
    stretch_ratio: float = 1.0,
    semitones: float = 0.0,
    *,
    target_frames: int | None = None,
    transient_mode: str = "crisp",
    preserve_formants: bool = False,
) -> np.ndarray:
    """Time-stretch and/or pitch-shift one stem, preserving shape and levels."""
    ratio = _stretch_ratio(stretch_ratio)
    shift = float(semitones)
    if not math.isfinite(shift):
        raise ValueError("semitones must be finite")
    if not math.isfinite(sample_rate) or sample_rate <= 0:
        raise ValueError("sample_rate must be positive and finite")
    if transient_mode not in TRANSIENT_MODES:
        raise ValueError("transient_mode must be one of: " + ", ".join(TRANSIENT_MODES))
    audio = np.asarray(samples, dtype=np.float32)
    if audio.ndim not in (1, 2):
        raise ValueError("samples must be mono or frames-by-channels")
    if audio.shape[0] == 0 or (audio.ndim == 2 and audio.shape[1] == 0):
        raise ValueError("samples must not be empty")
    if not np.isfinite(audio).all():
        raise ValueError("samples must contain only finite values")
    channels = 1 if audio.ndim == 1 else audio.shape[1]
    work = audio[:, None] if audio.ndim == 1 else audio
    wanted = expected_frames(work.shape[0], ratio) if target_frames is None else _target_frames(target_frames)
    if ratio == 1.0 and shift == 0.0:
        rendered = np.array(work, dtype=np.float32, copy=True)
    else:
        rendered = np.asarray(time_stretch(
            np.ascontiguousarray(work, dtype=np.float32),
            sample_rate,
            stretch_factor=ratio,
            pitch_shift_in_semitones=shift,
            high_quality=True,
            transient_mode=transient_mode,
            retain_phase_continuity=True,
            preserve_formants=preserve_formants,
        ), dtype=np.float32)
        if rendered.ndim != 2 or rendered.shape[1] != channels:
            raise ValueError("engine returned an unexpected audio shape")
        if not np.isfinite(rendered).all():
            raise ValueError("processed audio contains non-finite samples")
    fitted = _fit_frames(rendered, wanted)
    return np.ascontiguousarray(fitted[:, 0] if audio.ndim == 1 else fitted)


def transform_wav(
    source: Path | str,
    destination: Path | str,
    stretch_ratio: float = 1.0,
    semitones: float = 0.0,
    *,
    target_frames: int | None = None,
    transient_mode: str = "crisp",
    preserve_formants: bool = False,
) -> int:
    """Transform a WAV file into a new float WAV and return output frames."""
    samples, sample_rate = sf.read(Path(source), dtype="float32", always_2d=False)
    output = transform_stem(
        samples,
        sample_rate,
        stretch_ratio,
        semitones,
        target_frames=target_frames,
        transient_mode=transient_mode,
        preserve_formants=preserve_formants,
    )
    destination_path = Path(destination)
    destination_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(destination_path, output, sample_rate, subtype=OUTPUT_SUBTYPE)
    return int(output.shape[0])


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--stretch-ratio", type=float, default=1.0,
                        help="Tempo/speed multiplier (target BPM / source BPM)")
    parser.add_argument("--semitones", type=float, default=0.0)
    parser.add_argument("--target-frames", type=int, default=None)
    parser.add_argument("--transient-mode", choices=TRANSIENT_MODES, default="crisp")
    parser.add_argument("--preserve-formants", action="store_true")
    args = parser.parse_args(argv)
    frames = transform_wav(
        args.source,
        args.destination,
        args.stretch_ratio,
        args.semitones,
        target_frames=args.target_frames,
        transient_mode=args.transient_mode,
        preserve_formants=args.preserve_formants,
    )
    print(json.dumps({
        "engine": ENGINE_NAME,
        "frames": frames,
        "stretch_ratio": args.stretch_ratio,
        "semitones": args.semitones,
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
