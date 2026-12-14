"""Estimate tempo, beat grid, and key for a mono analysis downmix."""
from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
from typing import Any

os.environ.setdefault(
    "NUMBA_CACHE_DIR",
    str(Path(__file__).resolve().parent / "media" / "numba-cache"),
)

import librosa
import numpy as np
from scipy import signal as scipy_signal
import soundfile as sf

MIN_TEMPO = 40.0
MAX_TEMPO = 240.0
MIN_CONFIDENCE_ALTERNATIVE = 0.15
MIN_RMS = 1e-4

TONIC_NAMES = ("C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B")
MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
MAJOR_CAMELOT = {0: 8, 7: 9, 2: 10, 9: 11, 4: 12, 11: 1, 6: 2, 1: 3, 8: 4, 3: 5, 10: 6, 5: 7}


def _mono(samples: np.ndarray) -> np.ndarray:
    audio = np.asarray(samples, dtype=np.float32)
    if audio.ndim == 2:
        return audio.mean(axis=1).astype(np.float32)
    if audio.ndim != 1:
        raise ValueError("samples must be mono or frames-by-channels")
    return audio


def _is_usable(signal: np.ndarray, sample_rate: int, minimum_seconds: float) -> bool:
    if sample_rate <= 0 or signal.size == 0 or signal.size / sample_rate < minimum_seconds:
        return False
    if not np.isfinite(signal).all():
        return False
    return float(np.sqrt(np.mean(signal.astype(np.float64) ** 2))) >= MIN_RMS


def _empty_tempo(fallback: bool) -> dict[str, Any]:
    return {
        "bpm": None,
        "confidence": 0,
        "alternatives": [],
        "firstBeat": None,
        "downbeat": None,
        "beats": [],
        "beatConfidence": 0,
        "fallback": fallback,
    }


def _alternatives(bpm: float, regularity: float, fallback: bool,
                  autocorrelation_at: Any) -> list[dict[str, Any]]:
    alternatives = []
    for factor, label in ((0.5, "half"), (2.0, "double")):
        candidate = bpm * factor
        if candidate < MIN_TEMPO or candidate > MAX_TEMPO:
            continue
        confidence = float(np.clip(regularity * autocorrelation_at(candidate), 0, 1))
        if fallback:
            confidence *= 0.75
        if confidence >= MIN_CONFIDENCE_ALTERNATIVE:
            alternatives.append({
                "bpm": round(candidate, 2),
                "label": label,
                "confidence": round(confidence, 3),
            })
    return sorted(alternatives, key=lambda item: item["confidence"], reverse=True)


def _best_downbeat(signal: np.ndarray, sample_rate: int, beats: np.ndarray) -> float:
    if beats.size < 4:
        return round(float(beats[0]), 4)
    cutoff = min(150.0, sample_rate * 0.45)
    sos = scipy_signal.butter(4, cutoff / (sample_rate / 2), btype="low", output="sos")
    low = scipy_signal.sosfilt(sos, signal.astype(np.float64))
    energies = []
    for beat in beats:
        start = max(0, int((float(beat) - 0.04) * sample_rate))
        end = min(len(low), int((float(beat) + 0.08) * sample_rate))
        window = low[start:end]
        energies.append(float(np.mean(window ** 2)) if window.size else 0.0)
    best_phase = 0
    best_score = -1.0
    for phase in range(4):
        values = energies[phase::4]
        if not values:
            continue
        score = float(np.mean(values))
        if score > best_score:
            best_score = score
            best_phase = phase
    return round(float(beats[best_phase]), 4)


def analyze_tempo(samples: np.ndarray, sample_rate: int, *, fallback: bool = False) -> dict[str, Any]:
    signal = _mono(samples)
    if not _is_usable(signal, sample_rate, 1.5):
        return _empty_tempo(fallback)
    hop_length = 512
    onset = librosa.onset.onset_strength(y=signal, sr=sample_rate, hop_length=hop_length)
    if onset.size < 3 or not np.isfinite(onset).all() or float(np.max(onset)) <= 1e-5:
        return _empty_tempo(fallback)
    _tempo, beats = librosa.beat.beat_track(
        onset_envelope=onset,
        sr=sample_rate,
        hop_length=hop_length,
        units="time",
        trim=True,
    )
    beat_times = np.asarray(beats, dtype=np.float64)
    if beat_times.size < 3:
        return _empty_tempo(fallback)
    indices = np.arange(beat_times.size, dtype=np.float64)
    slope, intercept = np.polyfit(indices, beat_times, 1)
    if not math.isfinite(float(slope)) or slope <= 0:
        return _empty_tempo(fallback)
    bpm = 60.0 / float(slope)
    if bpm < MIN_TEMPO or bpm > MAX_TEMPO:
        return _empty_tempo(fallback)
    period = 60.0 / bpm
    residual = beat_times - (slope * indices + intercept)
    rmse = float(np.sqrt(np.mean(residual ** 2)))
    regularity = float(np.clip(1.0 - (rmse / period) * 3.0, 0, 1))
    beat_frames = np.clip(np.round(beat_times * sample_rate / hop_length).astype(int),
                          0, onset.size - 1)
    alignment = float(np.mean(onset[beat_frames]) / max(float(np.mean(onset)), 1e-9))
    alignment_score = float(np.clip((alignment - 1.5) / 4.5, 0, 1))
    max_lag = max(2, int(math.ceil(60.0 / MIN_TEMPO * sample_rate / hop_length * 2)) + 2)
    autocorrelation = librosa.autocorrelate(onset, max_size=max_lag)
    max_autocorrelation = max(float(autocorrelation[0]), 1e-9)

    def autocorrelation_at(candidate_bpm: float) -> float:
        lag = 60.0 / candidate_bpm * sample_rate / hop_length
        if lag <= 0 or lag >= autocorrelation.size - 1:
            return 0.0
        lower = int(math.floor(lag))
        fraction = lag - lower
        value = (1 - fraction) * autocorrelation[lower] + fraction * autocorrelation[lower + 1]
        return max(0.0, float(value) / max_autocorrelation)

    primary_ac = autocorrelation_at(bpm)
    confidence = float(np.clip(regularity * (0.6 * alignment_score + 0.4 * primary_ac), 0, 1))
    if fallback:
        confidence *= 0.75
    alternatives = _alternatives(bpm, regularity, fallback, autocorrelation_at)
    first_beat = round(float(beat_times[0]), 4)
    downbeat = _best_downbeat(signal, sample_rate, beat_times)
    return {
        "bpm": round(bpm, 2),
        "confidence": round(confidence, 3),
        "alternatives": alternatives,
        "firstBeat": first_beat,
        "downbeat": downbeat,
        "beats": [round(float(value), 4) for value in beat_times],
        "beatConfidence": round(regularity, 3),
        "fallback": fallback,
    }


def _camelot(tonic_index: int, mode: str) -> str:
    major_pitch = tonic_index if mode == "major" else (tonic_index + 3) % 12
    return str(MAJOR_CAMELOT[major_pitch]) + ("B" if mode == "major" else "A")


def analyze_key(samples: np.ndarray, sample_rate: int) -> dict[str, Any]:
    unknown: dict[str, Any] = {"key": None, "confidence": 0, "alternatives": []}
    signal = _mono(samples)
    if not _is_usable(signal, sample_rate, 0.5):
        return unknown
    chroma = librosa.feature.chroma_cqt(y=signal, sr=sample_rate, hop_length=512)
    if chroma.size == 0:
        return unknown
    mean_chroma = np.mean(chroma, axis=1)
    if float(np.sum(mean_chroma)) <= 1e-5:
        return unknown
    scored: list[tuple[float, int, str]] = []
    for tonic in range(12):
        for mode, profile in (("major", MAJOR_PROFILE), ("minor", MINOR_PROFILE)):
            rotated = np.roll(profile, tonic)
            correlation = float(np.corrcoef(mean_chroma, rotated)[0, 1])
            scored.append((correlation, tonic, mode))
    scored.sort(reverse=True)
    candidates = []
    for correlation, tonic, mode in scored[:4]:
        candidates.append({
            "tonic": TONIC_NAMES[tonic],
            "mode": mode,
            "label": TONIC_NAMES[tonic] + " " + mode,
            "camelot": _camelot(tonic, mode),
            "confidence": round(float(np.clip(correlation, 0, 1)), 3),
        })
    return {
        "key": candidates[0],
        "confidence": candidates[0]["confidence"],
        "alternatives": candidates[1:],
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("tempo", "key"))
    parser.add_argument("source", type=Path)
    parser.add_argument("--fallback", action="store_true",
                        help="Tempo input is a full mix because no Drums stem exists")
    args = parser.parse_args(argv)
    samples, sample_rate = sf.read(args.source, dtype="float32", always_2d=False)
    if args.mode == "tempo":
        result = analyze_tempo(samples, sample_rate, fallback=args.fallback)
    else:
        result = analyze_key(samples, sample_rate)
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
