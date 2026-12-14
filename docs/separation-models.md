# Guitar separation candidates for [#2](https://github.com/mrdja026/sound-shenaniganz/issues/2)

**Use Demucs v4 `htdemucs_6s` as the proof-of-concept default.** The [UVR download manifest](https://github.com/TRvlvr/application_data/blob/main/filelists/download_checks.json) lists the same [checkpoint](https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th) as the upstream [model definition](https://github.com/facebookresearch/demucs/blob/main/demucs/remote/htdemucs_6s.yaml) and [weights index](https://github.com/facebookresearch/demucs/blob/main/demucs/remote/files.txt). This lets us use Demucs directly on Windows without automating the UVR desktop interface.

The [Demucs release notes](https://github.com/facebookresearch/demucs/blob/main/docs/release.md) list drums, bass, other, vocals, guitar and piano. Retain piano separately during evaluation so a listener can check whether guitar notes end up there or in other. The [authors](https://github.com/facebookresearch/demucs#readme) describe the model as experimental and flag piano bleed and artifacts. Compare sparse and dense sections of each source song, listening for lost guitar attacks, interrupted sustain and vocals or cymbals leaking into guitar. File presence alone cannot settle the default.

## Alternatives

- [Demucs v4 `htdemucs_ft`](https://github.com/facebookresearch/demucs/blob/main/docs/training.md) appears in the same UVR manifest. Its four targets leave guitar grouped with other. It would require a second separation pass to meet the ticket.
- [MVSep Mega 53 Stems](https://github.com/ZFTurbo/Music-Source-Separation-Training/releases/tag/v1.0.21) distinguishes acoustic and electric guitar. Its author recommends at least 16 GB of VRAM even at batch size one and warns of overlapping outputs. That leaves little headroom on the target card, and summing those outputs risks duplicating sounds. UVR compatibility remains unverified. Exclude it from the first trial.

## Repeat the Windows validation

Run PowerShell from the repository root with Python 3.12, FFmpeg and ffprobe on PATH. This host already had PyTorch 2.6.0+cu118. The trial inherited it via a virtual environment with system packages and installed matching TorchAudio locally because the existing cu124 build failed to load. For a clean environment, install both together.

```powershell
python -m venv media/bench-env
$python = "media/bench-env/Scripts/python.exe"
& $python -m pip install torch==2.6.0 torchaudio==2.6.0 --index-url https://download.pytorch.org/whl/cu118
& $python -m pip install demucs==4.0.1 soundfile==0.13.1 mypy
curl.exe -fL https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th -o media/5c90dfd2-34c22ccb.th
& $python -m unittest discover
& $python -m mypy --cache-dir media/mypy --ignore-missing-imports --follow-imports=silent validate_gpu.py test_validate_gpu.py
& $python validate_gpu.py "media/song.wav" "media/run-01"
```

Use a new output directory per song. The script checks the 52.44 MiB checkpoint against its full SHA-256 before loading. It follows the [Demucs CLI](https://github.com/facebookresearch/demucs/blob/main/demucs/separate.py) normalization and uses one shift (seed 0), 7.8-second segments and 25% overlap. Each invocation processes one song on CUDA and writes six unscaled 44.1 kHz stereo float WAVs plus report.json. A failed run can leave a partial directory. Only use completed runs with a report.

## Measurements

### CPU and CUDA comparison (Windows)

The same 249.24-second Woke Up This Morning MP3 and `htdemucs_6s` settings were run on the project machine using `validate_gpu.py --device cpu` and `--device gpu`. Both produced all six stems. The CPU run took 33.23 seconds and the RTX 4080 SUPER run took 5.01 seconds; this processing timer includes decoding, inference and WAV writes, but excludes process startup and checkpoint loading. CUDA peak allocator use was 619 MiB allocated / 896 MiB reserved; CPU peak memory and full end-to-end times were not measured. Both vocal files were stereo 44.1 kHz with 10,991,484 frames, with an RMS sample difference of approximately 0.000077. These figures are one run on a high-end machine, not a performance guarantee. The generated stems are under ignored `media/ab-device-cpu/` and `media/ab-device-gpu/` for listening; subjective comparison remains to be done.

Apple Silicon MPS and CPU remain untested. On a Mac, repeat both commands with the same source and inspect all six stems, elapsed time, memory, and the reported device before describing that platform as validated. Automatic mode falls back to CPU when GPU inference fails; forced GPU mode reports the failure.

On native Windows with RTX 4080 SUPER and driver 617.42, the first 10-second mono test tone took 4.22 s. All six WAVs had 441,000 stereo frames with finite samples. Peak PyTorch CUDA memory was 618.42 MiB allocated and 832 MiB reserved. These are allocator peaks, excluding driver context and unrelated GPU use. The timer includes decoding, first inference, synchronization and WAV writes, excluding process startup and checkpoint loading.

### Full songs on the same GPU

All three inputs were 48 kHz stereo MP3s. Each ran in a separate process, one at a time, with the same timing boundaries as the tone. The last column gives peak PyTorch allocation and reservation in MiB.

| Source song | Duration (s) | Processing (s) | Frames per stem | Allocated / reserved |
| --- | ---: | ---: | ---: | ---: |
| Sisqo - Thong Song [Explicit Remix] (feat. Foxy Brown) | 255.002 | 4.906 | 11,245,569 | 619.35 / 896 |
| Woke Up This Morning | 249.240 | 4.955 | 10,991,484 | 619.35 / 896 |
| Gimme Shelter | 292.080 | 5.677 | 12,880,728 | 619.35 / 896 |

All eighteen WAVs matched independent FFmpeg decodes at 44.1 kHz in frame count. Each contained two channels, finite samples and nonzero signal. The local reports and full stems are in `media/sisqo/`, `media/woke/` and `media/Gimme Shelter/stems/`. No outputs were missing.

Whole-song RMS levels in dBFS (unit amplitude reference, both channels combined) help distinguish quiet stems from empty files.

| Song | Vocals | Drums | Bass | Guitar | Other | Piano |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Thong Song remix | -16.27 | -15.96 | -16.38 | -27.84 | -26.07 | -44.85 |
| Woke Up This Morning | -20.57 | -15.99 | -18.09 | -28.23 | -32.85 | -42.04 |
| Gimme Shelter | -16.73 | -14.30 | -20.19 | -16.55 | -25.95 | -57.46 |

**Playback caution.** The remix drums and vocals peaked at 1.380 and 1.456 respectively. Woke Up This Morning drums peaked at 1.229. Gimme Shelter drums, vocals and guitar peaked at 1.241, 1.220 and 1.025 respectively. Float WAVs preserve those samples. Playback or integer conversion at unity gain can clip.

### Listening check

Local audition copies `media/sisqo-listen.wav` and `media/woke-listen.wav` use the same half gain throughout, with short edge fades. Each block plays nine seconds followed by one second of silence. Compare the source, guitar, other, piano, vocals, drums and bass in that order. The first sequence starts at 0:00 in each reel and the second at 1:10.

- The first excerpts begin at 2:55 in the remix and 2:50 in Woke Up This Morning, near each guitar stem's highest-energy five-second window.
- Both second excerpts begin at 0:45. In Woke Up This Morning, guitar drops from -21.7 to -49.0 dBFS across these excerpts while other rises from -72.7 to -31.1. Listen for whether the instrumentation actually changes or the model moves guitar into other.
- The Gimme Shelter comparison in `media/Gimme Shelter/listen.wav` follows the same sequence and gain, using passages at 2:10 and 0:15.

### Decision for #2

The listener rated the first two comparisons acceptable for the proof of concept at the quality of the downloaded MP3s. This was an overall assessment. No individual bleed or artifact ratings were supplied. Gimme Shelter received technical checks only. Its guitar stem measured about 11 dB louder in RMS than those of the first two songs, which makes it useful for further listening but cannot establish isolation quality.

Use `htdemucs_6s` because the listener accepted the results, it produced all five requested stems in one pass on every song and each run took under six seconds on the target GPU. Keep piano separate and warn that a present stem can still be quiet or contain other instruments.
