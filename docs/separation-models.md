# Guitar separation candidates for [#2](https://github.com/mrdja026/sound-shenaniganz/issues/2)

**Test Demucs v4 `htdemucs_6s` first.** The [UVR download manifest](https://github.com/TRvlvr/application_data/blob/main/filelists/download_checks.json) lists the same [checkpoint](https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th) as the upstream [model definition](https://github.com/facebookresearch/demucs/blob/main/demucs/remote/htdemucs_6s.yaml) and [weights index](https://github.com/facebookresearch/demucs/blob/main/demucs/remote/files.txt). This lets us use Demucs directly on Windows without automating the UVR desktop interface.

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

On native Windows with RTX 4080 SUPER and driver 617.42, the first 10-second mono test tone took 4.22 s. All six WAVs had 441,000 stereo frames with finite samples. Peak PyTorch CUDA memory was 618.42 MiB allocated and 832 MiB reserved. These are allocator peaks, excluding driver context and unrelated GPU use. The timer includes decoding, first inference, synchronization and WAV writes, excluding process startup and checkpoint loading.

**Default pending.** The synthetic signal exercises segmentation and output timing only. For each local song, record its duration, elapsed seconds, both memory peaks, missing or silent stems and listening notes for vocals, drums, bass, guitar and other. Check guitar both solo and against the source at matching timestamps before recommending a default.
