"""Measure one local HTDemucs six-stem run on CUDA."""
import argparse
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import random
from time import perf_counter

from demucs.apply import apply_model
from demucs.htdemucs import HTDemucs
from demucs.separate import load_track
from demucs.states import load_model
import soundfile as sf
import torch

CHECKPOINT = Path("media/5c90dfd2-34c22ccb.th")
SHA256 = "34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd"


def run(source: Path, output: Path) -> None:
    gpu = torch.cuda.get_device_name()
    with CHECKPOINT.open("rb") as weights:
        if hashlib.file_digest(weights, "sha256").hexdigest() != SHA256:
            raise ValueError("Unexpected checkpoint digest")
        weights.seek(0)
        with torch.serialization.safe_globals([HTDemucs, Fraction]):
            model = load_model(torch.load(weights, map_location="cpu", weights_only=True))
    model.eval()
    random.seed(0)
    torch.cuda.reset_peak_memory_stats()
    start = perf_counter()
    track = load_track(source, model.audio_channels, model.samplerate)
    reference = track.mean(0)
    mean, scale = reference.mean(), reference.std()
    if not torch.isfinite(scale) or scale <= 0:
        raise ValueError("No usable mono signal for Demucs normalization")
    output.mkdir(parents=True)
    normalized = (track - mean) / scale
    stems = apply_model(model, normalized[None], device="cuda", shifts=1,
                        overlap=0.25, split=True, progress=True)[0]
    torch.cuda.synchronize()
    peaks = {}
    for name, stem in zip(model.sources, stems, strict=True):
        samples = stem * scale + mean
        peak = samples.abs().max().item()
        if not torch.isfinite(samples).all():
            raise ValueError(f"Nonfinite {name} output")
        peaks[name] = peak
        sf.write(output / f"{name}.wav", samples.T.numpy(), model.samplerate, subtype="FLOAT")
    report = {
        "model": "htdemucs_6s",
        "gpu": gpu,
        "source": source.name,
        "duration_seconds": track.shape[-1] / model.samplerate,
        "seconds": perf_counter() - start,
        "peak_allocated_mib": torch.cuda.max_memory_allocated() / 2**20,
        "peak_reserved_mib": torch.cuda.max_memory_reserved() / 2**20,
        "sample_peaks": peaks,
    }
    summary = json.dumps(report, indent=2)
    (output / "report.json").write_text(summary, encoding="utf-8")
    print(summary)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path, help="New directory for this run")
    args = parser.parse_args()
    run(args.source, args.output)
