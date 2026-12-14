# Matching engine and processing contract for [#11](https://github.com/mrdja026/sound-shenaniganz/issues/11)

**Use Pedalboard 0.9.26's `time_stretch`, which wraps the bundled Rubber Band library, as the local stem time-stretch and pitch-shift engine.** It keeps stem levels and stereo balance close to the source, processes stretched-and-shifted audio in one pass, and exposes transient/formant/Rubber Band quality controls. The Phase vocoder in `librosa` remains only as the comparison baseline.

## Processing contract

`transform_audio.py` exposes the reusable contract for later endpoint and UI work:

- `expected_frames(frames, stretch_ratio)` returns `max(1, floor(frames / stretch_ratio + 0.5))`. `stretch_ratio` is a tempo/speed multiplier (`target BPM / source BPM`): `1.2` makes audio 20% faster and produces `round(frames / 1.2)` output frames. All stems of one source song receive the same `target_frames` so they cannot drift apart.
- `fit_frames(audio, frames)` trims or zero-pads frames-by-channels audio to that shared target length.
- `transform_stem(samples, sample_rate, stretch_ratio=1.0, semitones=0.0, *, target_frames=None, transient_mode="crisp", preserve_formants=False)` accepts mono `(frames,)` or stereo/multichannel `(frames, channels)` float audio and returns the same shape as `float32` at the same sample rate. It never normalizes or applies automatic gain. Output longer than the target is trimmed; shorter output is zero-padded at the end. A ratio of `1.0` with zero semitones is a sample-exact bypass. Without an explicit target it rejects an engine frame count differing by more than one frame from `expected_frames`.
- `transform_wav(source, destination, ...)` transforms a WAV file and writes a `FLOAT` WAV at the original sample rate and channel count, returning the output frame count.
- The CLI exposes the same contract, for example: `python transform_audio.py input.wav output.wav --stretch-ratio 1.08 --semitones 2`.

Engine settings: `high_quality=True`, `transient_mode="crisp"`, `retain_phase_continuity=True`, and `preserve_formants=False`. Formant preservation stays available as an option, but it is off by default because enabling it changed channel/level balance in synthetic checks: a mono 440 Hz tone shifted +2 semitones dropped to 0.840 of its input RMS (about -1.5 dB), and a stereo left/right 440/880 Hz pair with a 2:1 level ratio changed to 1.374:1 (about -3.26 dB channel-balance change). With `preserve_formants=False` the mono RMS ratio was 0.997 and the stereo ratio stayed 2.0.

Drums use the same routine with semitones set to zero; pitch shifting is never applied to Drums in the matching workflow.

## Setup and repeatable checks

The shared Python environment has NumPy 2.3.5, while the old `numba` 0.61.0 rejected that version and prevented `librosa.effects` from importing. Upgrade `numba` to 0.68.1 alongside Pedalboard. On this host, Numba's cache write into the global `site-packages` `__pycache__` hung, so point `NUMBA_CACHE_DIR` at a writable local folder before importing `librosa`; the benchmark script sets this automatically before importing `librosa`.

Tested versions: Pedalboard 0.9.26, numba 0.68.1, librosa 0.10.2.post1, NumPy 2.3.5, and soundfile 0.13.1. For a fresh Python 3.12 environment, first follow the GPU environment setup in `docs/separation-models.md`, then install the matching and analysis packages:

```powershell
$python = "media/bench-env/Scripts/python.exe"
& $python -m pip install numpy==2.3.5 librosa==0.10.2.post1 soundfile==0.13.1 pedalboard==0.9.26 numba==0.68.1
```

In the existing validated environment, install the two new pins and run the checks:

```powershell
$python = "media/bench-env/Scripts/python.exe"
& $python -m pip install pedalboard==0.9.26 numba==0.68.1
$env:NUMBA_CACHE_DIR = (Join-Path (Get-Location) "media/numba-cache")
& $python -m unittest test_transform_audio -v
& $python -m mypy --cache-dir media/mypy --ignore-missing-imports --follow-imports=silent transform_audio.py test_transform_audio.py bench_match_engines.py
& $python bench_match_engines.py --output-dir media/matching-engine
```

The synthetic tests in `test_transform_audio.py` cover: +2 semitones from a 440 Hz sine landing near 493.9 Hz with unchanged length and level within ±5%; stretch-only ratios of 0.8 and 1.2 preserving 440 Hz and level; combined stretch plus shift preserving level within ±5%; independent stereo channels and relative levels; coincident pulses staying peak-aligned across two stems given the same `target_frames`; sample-exact zero-operation; frame rounding, trimming and zero-padding; float WAV output; and rejection of invalid audio/parameters.

Reproduce the real-stem comparison with the benchmark command above. It reads 10-second excerpts from existing project stems, writes `media/matching-engine/report.json` and audition WAVs under `media/matching-engine/audition/`. Those media outputs are local and ignored by Git.

## Real-stem comparison

Sources are existing project stems at 44.1 kHz stereo FLOAT: `media/woke/drums.wav` and `media/woke/vocals.wav` starting at 40.0 s, and `media/sisqo/guitar.wav` starting at 175.0 s. Every output had the expected frame count: 408,333 (drums ×1.08), 441,000 (vocal +2 st), 420,000 (vocal ×1.05 +2 st), 551,250 (vocal ×0.8 -3 st), and 479,348 (guitar ×0.92 -2 st). All outputs were finite.

| Case (10 s excerpt, settings) | Engine | Time (s) | RMS out/in | Balance change (dB) | Centroid out/in | Flatness out/in | Onset corr (best lag, frames) | Median f0 ratio (error, st) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Woke Drums ×1.08, 0 st | Pedalboard/Rubber Band | 0.619 | 0.9699 | +0.03 | 0.9846 | 0.9132 | 0.8951 (+1) | n/a |
| Woke Drums ×1.08, 0 st | librosa phase vocoder | 0.127 | 0.8322 | +0.219 | 0.8625 | 0.5205 | 0.8404 (-1) | n/a |
| Woke Vocals ×1.0, +2 st | Pedalboard/Rubber Band | 0.796 | 0.9846 | 0.0 | 1.1176 | 1.8319 | n/a | 1.1225 (0.0) |
| Woke Vocals ×1.0, +2 st | librosa phase vocoder | 0.156 | 0.6693 | +0.374 | 1.1599 | 1.4613 | n/a | 1.1225 (0.0) |
| Woke Vocals ×1.05, +2 st | Pedalboard/Rubber Band | 0.746 | 0.9834 | +0.003 | 1.1241 | 1.8507 | n/a | 1.1160 (-0.1) |
| Woke Vocals ×1.05, +2 st | librosa phase vocoder | 0.272 | 0.5312 | -0.457 | 1.1075 | 1.3206 | n/a | 1.1160 (-0.1) |
| Woke Vocals ×0.8, -3 st | Pedalboard/Rubber Band | 0.760 | 0.9841 | +0.008 | 0.8208 | 0.1358 | n/a | 0.8458 (+0.1) |
| Woke Vocals ×0.8, -3 st | librosa phase vocoder | 0.316 | 0.5155 | -0.156 | 0.8331 | 0.1238 | n/a | 0.8507 (+0.2) |
| Sisqo Guitar ×0.92, -2 st | Pedalboard/Rubber Band | 0.723 | 0.9842 | -0.165 | 0.8687 | 0.4005 | n/a | n/a |
| Sisqo Guitar ×0.92, -2 st | librosa phase vocoder | 0.286 | 0.4558 | -0.885 | 0.8999 | 0.4620 | n/a | n/a |

Formant-preservation check on Woke Vocals +2 semitones: the default (`preserve_formants=False`) ran in 0.796 s with RMS ratio 0.9846, f0 ratio 1.1225 (0.0 st error), centroid ratio 1.1176, and balance change 0.0 dB. With `preserve_formants=True` it ran in 0.902 s with RMS ratio 0.9304, peak ratio 1.0382, f0 ratio 1.1192 (-0.05 st error), centroid ratio 1.1216, and balance change -0.004 dB. Both stay in tune; the formant-preserved variant drops RMS by about 3% and raises peak by about 4%. The default remains `preserve_formants=False` to keep stem levels predictable, while the option is available for vocal-focused tuning.

Full-song timing on the 249.24 s Woke source song (10,991,484 stereo frames, 0.024 s load excluded):

| Source stem | Settings | Output frames | Transform time (s) | RMS out/in |
| --- | --- | ---: | ---: | ---: |
| Woke Vocals | ×1.05, +2 st | 10,468,080 | 17.961 | 0.9686 |
| Woke Drums | ×1.08, 0 st | 10,177,300 | 15.462 | 0.9639 |

The librosa baseline is faster on the short excerpts, but its phase vocoder loses 17-48% of RMS in pitch and combined cases and drifts channel balance by up to 0.885 dB. That level collapse would change stem balance whenever a song is matched, so it is not suitable. Pedalboard/Rubber Band kept RMS between 0.970 and 0.985 and stereo balance within ±0.17 dB across every case, including ±3 semitones and 20% tempo changes.

For Drums, Pedalboard kept spectral centroid closer to the source (0.985 vs 0.862) and had a higher onset-envelope correlation after allowing a one-hop (±~12 ms) alignment search (0.895 vs 0.840). The small lag also means future beat alignment should be checked after processing; all stems of a song use the same engine and frame target, so they stay aligned with each other. For Vocals, both engines moved pitch by the expected semitone interval (within 0.1-0.2 semitone of the target median f0); Pedalboard preserved level and stereo placement while librosa did not.

## Listening and audition notes

Audition WAVs were written for each case as `*-source.wav`, `*-pedalboard.wav`, and `*-librosa.wav` under `media/matching-engine/audition/`, plus `vocals-pitch-formants.wav` for the formant-preserved variant, with the machine-readable report in `media/matching-engine/report.json`.

Recorded audition findings from the measurements:

- Drums: Rubber Band keeps cymbal brightness and onset timing close to the source (centroid ratio 0.985, onset correlation 0.895 after a one-hop ~12 ms search), while the phase vocoder darkens the kit (centroid 0.862), loses 17% RMS, and has a lower onset correlation (0.840). The one-hop alignment difference is a beat-alignment check item for the later timeline work.
- Vocals: Rubber Band moves the median f0 by the requested +2 semitones within 0.0-0.1 semitone and leaves RMS at 0.983-0.985 and balance within 0.003 dB in solo and combined cases. The phase vocoder reaches the requested pitch but drops RMS to 0.531-0.669 and drifts balance by up to 0.457 dB, which would change vocal balance against the instrumental.
- Extreme shift: at ×0.8 tempo and -3 semitones, Rubber Band still lands within 0.1 semitone of the target median f0, keeps RMS at 0.984, and produces finite samples. Formant preservation stays in tune within 0.05 semitone but changes level/peak behavior as recorded above.
- Guitar: the combined ×0.92/-2 st shift keeps RMS at 0.984 and balance within 0.165 dB; the phase vocoder drops to 0.456 RMS and drifts balance by 0.885 dB.

Subjective listening confirmation by the listener/friend should be logged while listening to the audition files during the real-source-song validation ticket; the objective notes and audition files are ready for that check.

## Limitations

- Processing is offline host-side work: full 4-minute stems take about 15-18 seconds each, so a six-stem source song can take roughly 1.5-2 minutes sequentially. Later integration should show progress and cache processed buffers per session.
- Pedalboard is GPLv3 and bundles Rubber Band. This is acceptable for local development; any distribution of the application should review licensing first.
- Default `preserve_formants=False` favors level/stereo accuracy. Vocal formant preservation is available per call, but its balance and level effects should be auditioned before enabling it globally.
- Rubber Band's stretched output can shift onset alignment by about one onset hop in analysis; verify beat offset alignment against processed audio during the beat-alignment work.
- Extreme stretches and pitch shifts beyond the tested 0.8-1.2 ratio and ±3 semitones are not validated.
- Output frame padding is silence at the end, and all stems from one source song must be given the same `target_frames`; callers own that shared calculation.
