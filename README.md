# Sound Shenaniganz

Sound Shenaniganz is a local desktop app for separating songs into stems, combining multiple songs on a shared timeline, and exporting the mix.

For the Electron desktop build and installer, see [Desktop builds](docs/desktop.md).

The desktop app opens the [studio screen](docs/studio.md). It needs native helpers that currently build only on a Mac (`npm run native:build`).

## Build an Apple Silicon DMG

On an Apple Silicon Mac, install Node.js 22 or newer, npm, [uv](https://docs.astral.sh/uv/), and Homebrew FFmpeg (`brew install ffmpeg`). Run the following from the repository root; uv supplies a native Python 3.12 if needed:

```sh
npm install
uv venv --python 3.12 media/desktop-env
uv pip install --python media/desktop-env/bin/python torch==2.6.0 torchaudio==2.6.0 demucs==4.0.1 soundfile==0.13.1 librosa==0.10.2.post1 pedalboard==0.9.26 numba==0.68.1 numpy==2.3.5 pyinstaller==6.22.3
media/desktop-env/bin/python -c 'from validate_gpu import ensure_checkpoint, CHECKPOINT; ensure_checkpoint(CHECKPOINT)'
npm run desktop:processor
npm run native:build
CSC_IDENTITY_AUTO_DISCOVERY=false npm run desktop:installer -- --arm64
npm run desktop:test-packaged
```

The DMG is created in `media/desktop-release/` (currently `Sound Shenaniganz-0.1.0-arm64.dmg`). It includes the processor, model, and FFmpeg; recipients do not need Python or Node. It is unsigned and not notarized, so macOS Gatekeeper may require recipients to allow it in Privacy & Security. Review bundled dependency licenses before distributing it. The packaged smoke test covers CPU separation and playback; Apple GPU processing has not yet been validated. See [Desktop builds](docs/desktop.md) for additional details.

## Install on Windows or Apple Silicon Mac

Install these host tools first:

- Node.js 22 or newer and npm
- Python 3.12
- FFmpeg, with both `ffmpeg` and `ffprobe` on PATH
- Desktop Chrome or Edge

In PowerShell, from the repository root, install the JavaScript dependencies and start the app:

```powershell
npm ci
npm run dev
```

Keep this terminal open and visit the local URL Vite prints. The separation service runs in the Vite development server. The production static build does not include this local processing service.

### Set up local processing

Create a Python 3.12 environment and install dependencies. On Windows with a supported NVIDIA GPU, install the CUDA build of PyTorch:

```powershell
python -m venv media/bench-env
$python = "media/bench-env/Scripts/python.exe"
& $python -m pip install --upgrade pip
& $python -m pip install torch==2.6.0 torchaudio==2.6.0 --index-url https://download.pytorch.org/whl/cu118
& $python -m pip install demucs==4.0.1 soundfile==0.13.1 librosa==0.10.2.post1 pedalboard==0.9.26 numba==0.68.1 numpy==2.3.5
& $python -c "import torch; print(torch.cuda.get_device_name())"
```

For CPU-only Windows, replace the CUDA PyTorch installation command with `& $python -m pip install torch==2.6.0 torchaudio==2.6.0 --index-url https://download.pytorch.org/whl/cpu` and omit the CUDA device check. On Apple Silicon, use a native arm64 Python and install the macOS builds:

```sh
python3.12 -m venv media/bench-env
media/bench-env/bin/python -m pip install --upgrade pip
media/bench-env/bin/python -m pip install torch==2.6.0 torchaudio==2.6.0 demucs==4.0.1 soundfile==0.13.1 librosa==0.10.2.post1 pedalboard==0.9.26 numba==0.68.1 numpy==2.3.5
```

Install FFmpeg and ffprobe on PATH on both platforms. Apple GPU processing has not yet been validated on a Mac; automatic mode retries on CPU if GPU inference fails. The app downloads the 52 MiB `htdemucs_6s` checkpoint on its first separation and verifies its SHA-256. Model weights and generated media stay under the ignored `media/` directory.

Start the app with `npm run dev` for automatic detection, or use `npm run dev -- --device=cpu` and `npm run dev -- --device=gpu` to compare devices. The GPU option requires an available CUDA or Apple GPU and does not silently fall back. CPU processing may take substantially longer. The selected device appears in the separation progress.

If setup fails, check [the validated model and hardware notes](docs/separation-models.md).

## Separate a song

1. In the app, click **Choose song** and select an MP3, WAV or FLAC.
2. Click **Separate song**. The app saves the generated WAV stems in a song folder in the library without changing the timeline.

The first run downloads model weights and can take longer. Keep the app open while it processes. You can also import an existing WAV folder with **Add folder**, or add individual WAV files with **Add stems**.

The Library section also discovers existing stems in one folder per song under the project-root `library/` directory (or `Documents/Sound Shenaniganz/library` in the installed desktop app). Recognized files are `vocals.wav`, `drums.wav`, `bass.wav`, `guitar.wav`, `piano.wav`, and `other.wav`. Search and expand a song to add all or selected stems; the library and most recent workspace remain available after restart. Edit a song's title and artist from its library entry.

The library analyzes each song using all available stems, even before any are added to the timeline. Expand a song to see its BPM, key, confidence and any failure, or to retry analysis and save corrections. Unidentified stems are included as pitched audio until you identify them; tempo without a recognized drum stem is a lower-confidence fallback. Adding only selected stems carries the whole-song analysis into matching. Corrections survive restarts and reanalysis; changing the files or their stem types triggers a fresh analysis when the library is scanned. Analysis is an estimate, so check the results by ear.

Missing stems remain listed in the library. Use **Locate WAV** to restore audio while retaining the stem's identity. Before accepting different audio, the app shows its identity, duration and affected workspaces and asks for confirmation. Existing changed files are preserved. **Remove** excludes a song or stem from scans without deleting its files; use **Restore** on the library entry to include it again. **Delete audio** is a separate, confirmed action that removes selected library files and may make saved workspaces unavailable. Failures are reported in the library.

## Save a workspace

The app creates an Untitled workspace and autosaves changes every 10 seconds. Use **Save workspace** to save immediately, **Save as** to create an independent copy, or **New workspace** and the workspace selector to switch mixes. The most recently selected workspace reopens on launch. Workspaces use a versioned JSON file in the active library's `.workspaces` directory and reference library audio instead of duplicating it. They are local to that library and are not portable audio packages.

Directly added WAVs must be copied into the library before saving; use **Import timeline files to library** to do this while keeping their existing clip edits. Tempo, key and beat decisions are saved; opening a matched workspace recomputes its audio from the original library stems before the mix is available. If processing fails, retry or open another workspace; saved data is retained. The app warns if library analysis differs from the saved decisions and refuses to silently replace audio that changed since saving. Save errors remain visible and unsaved changes are protected when switching or closing. Missing stems and passages beyond a shorter replacement remain visible and unavailable while other audio can be used. Restore or replace the stem in the library, then retry recovery. For older workspaces with no saved passage duration, choosing the full replacement requires explicit confirmation.

Use **Import stem files** or **Import song folder** in the library to copy existing WAVs into a new library song. Choose the source song name and identify any unfamiliar stem names before importing. WAVs placed directly in a library song folder are discovered on launch; expand the song to assign a type to any unfamiliar files. Importing does not change the original files or the timeline.

## Run tests and build

```powershell
npm run build
npm test
```

`npm test` uses the installed Google Chrome. GPU integration coverage is optional:

```powershell
$env:TEST_GPU = "1"
npm test
```

## Separation setup notes

Install the dependencies above in `media/bench-env` and put FFmpeg and ffprobe on PATH. The first run downloads the model if needed and verifies its SHA-256. Keep the local server running.

1. Click **Choose song** and select one MP3, WAV or FLAC.
2. Click **Separate song**. Keep the tab open until the WAVs are saved in the library. Each run creates a song subfolder, adding a number if the name is taken. Add stems to the timeline when you are ready.

The Vite server sends the song to the local Python process using temporary storage on this PC, then saves the WAVs in the library. They remain after reload. Serving only the static build omits the processing service.

## Mix songs

Choose **Add folder** for a directory of WAVs. Each directory containing WAVs becomes a source song. Choose **Add stems** or drop individual WAVs, then enter the source song name to bring them in together as a new song. Click a colored song name to assign a stem to an existing song, name a new one or correct its sound group. Check the box to rename the song for all its stems.

The timeline groups matching sounds together. Each source song has a consistent color. Use **M** to mute and **S** to solo. While any solos are active, only soloed stems play, including any you previously muted. **Clear solos** returns to the mute settings. Each slider ranges from silence to 150% with 100% at unity gain. Start with low speaker volume because the mix can clip.

Click or drag anywhere on the waveforms to seek. Shorter stems fall silent when they end. Adding WAVs keeps existing levels, mutes and solos and pauses playback at zero.

Each stem starts as a full-length passage. Use its edge handles to trim it and the middle handle to move it; the Edit control also allows exact source and timeline times, splitting, duplication and deletion. Source times always refer to the original audio. Passages from the same stem cannot overlap. Edits never change the source WAV. A short fade at each passage edge reduces clicks, and playback and export use the same passage positions and fades. Tempo and key matching work with edited passages; a tempo change or revert that would cause overlap is refused so the passages can be moved or trimmed first.

Select a passage to reveal its controls; selecting with the keyboard leaves the playhead in place, while clicking a passage also seeks to that point. Use the zoom controls and horizontal scrollbar for precise work, or **Full arrangement** to return to the overview. When a reference beat grid is available, snapping is on by default for movement and trimming, including numeric edits; turn it off for exact unsnapped positions. The selected passage's handles also accept arrow keys (one beat when snapping, otherwise 0.01 seconds; Shift uses one second when snapping is off). Playback, snap and workspace saving remain accessible above the timeline while scrolling.

Use **Undo** and **Redo** in the playback controls for passage and group placement edits, including beat alignment. History lasts only for the active workspace session. Adding or reassigning stems, changing matching, or reopening or switching workspaces clears it so an older edit cannot restore incompatible audio.

## Align songs

Drag a song's alignment handle left or right to move all of its stems together. Click its name above the timeline to enter an offset in seconds or remove it from the mix. Offsets cannot be negative, and the song keeps its original speed. Removing a song leaves its files on disk.

Beat alignment shows a proposed movement based on the earliest passage of each song. Apply it explicitly to move the source song's passages together; matching the tempo alone does not move them. An alignment that would move any passage before zero is unavailable.

## Export a mix

The output meter shows the peak during playback. **CLIP** indicates a detected peak at or above full scale. Click it to clear the warning after adjusting your mix. Click **Export WAV** to choose a destination in Chrome or Edge. The exported stereo 32-bit float WAV includes offsets, volume, mute and solo settings, and ends with the last audible stem. It preserves samples above full scale, which can clip during playback or conversion to integer audio. Export activity and errors appear under **Export activity** until the page is reloaded.

## Verification

- `npm run build` checks TypeScript and builds the app in `app/dist`.
- `npm test` runs the browser and sample timing tests using installed Google Chrome and a temporary local server on port 5174. The tests generate their own audio.
- In PowerShell, set `$env:TEST_GPU='1'` before `npm test` to include a real GPU separation through the browser, using an isolated temporary library.
- [GPU validation](docs/separation-models.md) covers the separate Windows command for generating stems and its integration test.
