"""Compare Rubber Band (Pedalboard) with the librosa phase vocoder on real stems."""
from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass
from importlib.metadata import version
import json
import math
import os
from pathlib import Path
from time import perf_counter
from typing import Any

os.environ.setdefault(
    "NUMBA_CACHE_DIR",
    str(Path(__file__).resolve().parent / "media" / "numba-cache"),
)

import librosa
import numpy as np
import soundfile as sf

from transform_audio import (
    DEFAULT_PRESERVE_FORMANTS,
    DEFAULT_TRANSIENT_MODE,
    ENGINE_NAME,
    HIGH_QUALITY,
    OUTPUT_SUBTYPE,
    RETAIN_PHASE_CONTINUITY,
    expected_frames,
    fit_frames,
    transform_stem,
)

BASELINE_NAME = "librosa-phase-vocoder"
ANALYSIS_RATE = 22050


@dataclass(frozen=True)
class Case:
    name: str
    source: str
    start_seconds: float
    duration_seconds: float
    stretch_ratio: float
    semitones: float
    pitched: bool
    drums: bool


CASES = (
    Case("drums-stretch", "media/woke/drums.wav", 40.0, 10.0, 1.08, 0.0, False, True),
    Case("vocals-pitch", "media/woke/vocals.wav", 40.0, 10.0, 1.0, 2.0, True, False),
    Case("vocals-combined", "media/woke/vocals.wav", 40.0, 10.0, 1.05, 2.0, True, False),
    Case("vocals-extreme", "media/woke/vocals.wav", 40.0, 10.0, 0.8, -3.0, True, False),
    Case("guitar-combined", "media/sisqo/guitar.wav", 175.0, 10.0, 0.92, -2.0, False, False),
)


def librosa_transform(samples: np.ndarray, sample_rate: int, stretch_ratio: float,
                      semitones: float, target_frames: int) -> np.ndarray:
    audio = np.asarray(samples, dtype=np.float32)
    mono = audio.ndim == 1
    work = audio[:, None] if mono else audio
    channels = []
    for index in range(work.shape[1]):
        channel = work[:, index]
        if stretch_ratio != 1.0:
            channel = librosa.effects.time_stretch(channel, rate=stretch_ratio)
        if semitones != 0.0:
            channel = librosa.effects.pitch_shift(channel, sr=sample_rate, n_steps=semitones)
        channels.append(channel)
    combined = fit_frames(np.column_stack(channels).astype(np.float32), target_frames)
    return combined[:, 0] if mono else combined


def _rms(audio: np.ndarray) -> float:
    return float(np.sqrt(np.mean(audio.astype(np.float64) ** 2)))


def _mono(audio: np.ndarray) -> np.ndarray:
    return audio if audio.ndim == 1 else audio.mean(axis=1)


def _onset_envelope(mono: np.ndarray, sample_rate: int) -> np.ndarray:
    return librosa.onset.onset_strength(y=mono, sr=sample_rate, hop_length=512)


def _onset_alignment(source: np.ndarray, output: np.ndarray, sample_rate: int,
                     stretch_ratio: float) -> tuple[float, int]:
    source_env = _onset_envelope(_mono(source), sample_rate)
    output_env = _onset_envelope(_mono(output), sample_rate)
    original_index = np.arange(source_env.size, dtype=np.float64)
    mapped_output = np.interp(original_index / stretch_ratio,
                              np.arange(output_env.size, dtype=np.float64), output_env)
    size = min(source_env.size, mapped_output.size)
    source_env = source_env[:size]
    mapped_output = mapped_output[:size]
    best_correlation = 0.0
    best_lag = 0
    for lag in range(-8, 9):
        if lag >= 0:
            left = source_env[:size - lag]
            right = mapped_output[lag:]
        else:
            left = source_env[-lag:]
            right = mapped_output[:size + lag]
        margin = max(2, left.size // 20)
        left = left[margin:-margin]
        right = right[margin:-margin]
        if left.size < 2 or right.size < 2 or np.std(left) == 0 or np.std(right) == 0:
            continue
        correlation = float(np.corrcoef(left, right)[0, 1])
        if correlation > best_correlation:
            best_correlation = correlation
            best_lag = lag
    return best_correlation, best_lag


def _median_f0(audio: np.ndarray, sample_rate: int) -> float | None:
    mono = librosa.resample(_mono(audio), orig_sr=sample_rate, target_sr=ANALYSIS_RATE)
    f0, voiced, _probability = librosa.pyin(
        mono,
        fmin=65.0,
        fmax=1000.0,
        sr=ANALYSIS_RATE,
        frame_length=2048,
    )
    values = f0[np.asarray(voiced) & np.isfinite(f0)]
    if values.size < 3:
        return None
    return float(np.median(values))


def _metrics(source: np.ndarray, output: np.ndarray, sample_rate: int,
             case: Case, expected: int, seconds: float) -> dict[str, Any]:
    source_mono = _mono(source)
    output_mono = _mono(output)
    source_centroid = float(np.mean(librosa.feature.spectral_centroid(y=source_mono, sr=sample_rate)))
    output_centroid = float(np.mean(librosa.feature.spectral_centroid(y=output_mono, sr=sample_rate)))
    source_flatness = float(np.mean(librosa.feature.spectral_flatness(y=source_mono)))
    output_flatness = float(np.mean(librosa.feature.spectral_flatness(y=output_mono)))
    source_work = source if source.ndim == 2 else source[:, None]
    output_work = output if output.ndim == 2 else output[:, None]
    balance_in = _rms(source_work[:, 0]) / max(_rms(source_work[:, -1]), 1e-12)
    balance_out = _rms(output_work[:, 0]) / max(_rms(output_work[:, -1]), 1e-12)
    metrics: dict[str, Any] = {
        "seconds": round(seconds, 3),
        "frames_in": int(source_work.shape[0]),
        "frames_out": int(output_work.shape[0]),
        "frames_expected": expected,
        "rms_ratio": round(_rms(output_work) / max(_rms(source_work), 1e-12), 4),
        "peak_ratio": round(float(np.max(np.abs(output_work)) / max(float(np.max(np.abs(source_work))), 1e-12)), 4),
        "channel_balance_change_db": round(20 * math.log10(max(balance_out, 1e-12) / max(balance_in, 1e-12)), 3),
        "spectral_centroid_ratio": round(output_centroid / max(source_centroid, 1e-12), 4),
        "spectral_flatness_ratio": round(output_flatness / max(source_flatness, 1e-12), 4),
        "finite": bool(np.isfinite(output).all()),
    }
    if case.drums:
        onset_correlation, onset_lag = _onset_alignment(
            source, output, sample_rate, case.stretch_ratio)
        metrics["onset_envelope_correlation"] = round(onset_correlation, 4)
        metrics["onset_envelope_lag_frames"] = onset_lag
        source_crest = float(np.max(np.abs(source_work))) / max(_rms(source_work), 1e-12)
        output_crest = float(np.max(np.abs(output_work))) / max(_rms(output_work), 1e-12)
        metrics["crest_factor_ratio"] = round(output_crest / max(source_crest, 1e-12), 4)
    if case.pitched:
        source_f0 = _median_f0(source, sample_rate)
        output_f0 = _median_f0(output, sample_rate)
        expected_ratio = 2 ** (case.semitones / 12)
        metrics["source_median_f0_hz"] = None if source_f0 is None else round(source_f0, 2)
        metrics["output_median_f0_hz"] = None if output_f0 is None else round(output_f0, 2)
        metrics["f0_ratio"] = None if source_f0 is None or output_f0 is None else round(output_f0 / source_f0, 4)
        metrics["expected_f0_ratio"] = round(expected_ratio, 4)
        metrics["f0_error_semitones"] = (
            None if source_f0 is None or output_f0 is None
            else round(12 * math.log2((output_f0 / source_f0) / expected_ratio), 3)
        )
    return metrics


def _read_excerpt(case: Case) -> tuple[np.ndarray, int]:
    path = Path(case.source)
    if not path.exists():
        raise FileNotFoundError("Missing validation audio: " + str(path))
    info = sf.info(path)
    start = round(case.start_seconds * info.samplerate)
    frames = round(case.duration_seconds * info.samplerate)
    samples, sample_rate = sf.read(path, start=start, frames=frames, dtype="float32", always_2d=False)
    return samples, sample_rate


def _warm_up() -> None:
    sample_rate = 44100
    t = np.arange(sample_rate // 4, dtype=np.float32) / sample_rate
    tone = (0.1 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    transform_stem(tone, sample_rate, 1.05, 1.0)
    librosa_transform(tone, sample_rate, 1.05, 1.0, expected_frames(tone.size, 1.05))


def benchmark(output_dir: Path | None) -> dict[str, Any]:
    _warm_up()
    if output_dir is not None:
        (output_dir / "audition").mkdir(parents=True, exist_ok=True)
    report: dict[str, Any] = {
        "chosen_engine": {
            "name": ENGINE_NAME,
            "package": "pedalboard",
            "version": version("pedalboard"),
            "settings": {
                "high_quality": HIGH_QUALITY,
                "transient_mode": DEFAULT_TRANSIENT_MODE,
                "retain_phase_continuity": RETAIN_PHASE_CONTINUITY,
                "preserve_formants": DEFAULT_PRESERVE_FORMANTS,
                "output_subtype": OUTPUT_SUBTYPE,
            },
        },
        "baseline": {
            "name": BASELINE_NAME,
            "librosa_version": version("librosa"),
        },
        "cases": [],
    }
    for case in CASES:
        samples, sample_rate = _read_excerpt(case)
        frames = samples.shape[0]
        wanted = expected_frames(frames, case.stretch_ratio)
        chosen_start = perf_counter()
        chosen = transform_stem(samples, sample_rate, case.stretch_ratio, case.semitones,
                                target_frames=wanted)
        chosen_seconds = perf_counter() - chosen_start
        baseline_start = perf_counter()
        baseline = librosa_transform(samples, sample_rate, case.stretch_ratio,
                                     case.semitones, wanted)
        baseline_seconds = perf_counter() - baseline_start
        entry = {
            "case": asdict(case),
            "sample_rate": sample_rate,
            "engine": _metrics(samples, chosen, sample_rate, case, wanted, chosen_seconds),
            "baseline": _metrics(samples, baseline, sample_rate, case, wanted, baseline_seconds),
        }
        report["cases"].append(entry)
        if output_dir is not None:
            prefix = output_dir / "audition" / case.name
            sf.write(str(prefix) + "-source.wav", samples, sample_rate, subtype=OUTPUT_SUBTYPE)
            sf.write(str(prefix) + "-pedalboard.wav", chosen, sample_rate, subtype=OUTPUT_SUBTYPE)
            sf.write(str(prefix) + "-librosa.wav", baseline, sample_rate, subtype=OUTPUT_SUBTYPE)
        if case.name == "vocals-pitch":
            preserved_start = perf_counter()
            preserved = transform_stem(
                samples, sample_rate, case.stretch_ratio, case.semitones,
                target_frames=wanted, preserve_formants=not DEFAULT_PRESERVE_FORMANTS,
            )
            preserved_seconds = perf_counter() - preserved_start
            report["formant_check"] = {
                "case": case.name,
                "default_metrics": entry["engine"],
                "formant_preserved_metrics": _metrics(
                    samples, preserved, sample_rate, case, wanted, preserved_seconds),
            }
            if output_dir is not None:
                prefix = output_dir / "audition" / (case.name + "-formants")
                sf.write(str(prefix) + ".wav", preserved, sample_rate, subtype=OUTPUT_SUBTYPE)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=Path("media/matching-engine"),
                        help="Directory for report.json and audition WAVs")
    args = parser.parse_args(argv)
    report = benchmark(args.output_dir)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    text = json.dumps(report, indent=2)
    (args.output_dir / "report.json").write_text(text + "\n", encoding="utf-8")
    print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
