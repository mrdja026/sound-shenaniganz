# Apple Silicon packaging handoff

Last updated: 2026-12-15. Current branch: `apple-silicon-packaging`. The library handoff below is historical where its branch, package status, or validation claims differ from this section.

- Chose Electron for the first Apple Silicon package, retaining the existing desktop integration and bundled processor. The goal is an unsigned DMG that can be shared via GitHub; signing and notarization are not configured.
- To build the DMG from a fresh Apple Silicon checkout, follow **Build an Apple Silicon DMG** in `README.md` or **Apple Silicon** in `docs/desktop.md`. The steps install Node dependencies, create a Python 3.12 environment with uv, download and verify the checkpoint, freeze the processor, and run electron-builder for arm64. Output is `media/desktop-release/Sound Shenaniganz-0.1.0-arm64.dmg` for version 0.1.0; generated files and environments under `media/` are ignored by Git.
- `scripts/build-processor.mjs` bundles Homebrew FFmpeg and its shared libraries with adjusted paths. The package includes the processor, checkpoint and FFmpeg; recipients do not need a development Python or Node installation. Review dependency licenses before distribution.
- Fixed a packaged playback failure: Vite had inlined the output meter worklet as a data URL, which Electron failed to load. `app/meter.ts` now requests a separate worklet asset. The packaged smoke test checks that a library stem loads and playback starts as well as running CPU separation, analysis and transformation.
- The unsigned DMG was rebuilt successfully. The packaged smoke test passed with Homebrew removed from PATH, and a copy of the user's six Fugees stems loaded and started playback. This does not establish audible quality or validate native dialogs and export end to end. Apple GPU processing remains unvalidated; automatic mode can fall back to CPU. Gatekeeper may require recipients to allow the unsigned, unnotarized app in Privacy & Security.
- The lockfile was updated during setup because `npm ci` failed with the installed npm version. The packaging changes and documentation are in the working tree; check `git status` before further work.

---

# Historical handoff: persistent library and simpler song workflow

Last updated: 2026-12-15. This handoff covers the library work and the next manual verification steps. The earlier matching and Electron handoff is preserved below as historical context; where it differs from this section, this section is newer.

## Current state

- Branch: `feat/UX-and-lib-improvments`.
- Implemented and committed: `4b4f517` (library browsing, #19), `61a9129` (separation directly to the library, #20), and `c93418a` (import and identify stems, #21).
- The working tree also contains pre-existing changes to `.gitignore` and `CONTEXT.md`, plus untracked `.scratch/` and `WhatWeDid.md`. Do not discard or commit them without understanding their contents. The local `.gitignore` change currently ignores `/library`; it is not included in the commits above, so preserve it before staging audio files.
- Issue [#16](https://github.com/mrdja026/sound-shenaniganz/issues/16) was closed at the user's explicit request. Do not describe it as open based on the older handoff below.
- [#18](https://github.com/mrdja026/sound-shenaniganz/issues/18) is the library specification. Tickets [#19](https://github.com/mrdja026/sound-shenaniganz/issues/19), [#20](https://github.com/mrdja026/sound-shenaniganz/issues/20), and [#21](https://github.com/mrdja026/sound-shenaniganz/issues/21) were implemented and remain open for the user's UI verification. Native GitHub blockers still list #19 for #20–#24 even though its implementation is present. Recheck issue states before changing them.
- Not yet implemented: [#22](https://github.com/mrdja026/sound-shenaniganz/issues/22) (library analysis before mixing), [#23](https://github.com/mrdja026/sound-shenaniganz/issues/23) (missing, removed, and deleted stems), and [#24](https://github.com/mrdja026/sound-shenaniganz/issues/24) (switching library folders).
- The user explicitly said GitHub operations are authorized and not to ask again for GitHub permission. This does not change sandbox requirements.

## Decisions and scope

- A **library** is a persistent collection of separated stems grouped by source song. The user can search songs, expand one, and add all stems or selected stems. Already-added library stems are skipped when adding again.
- The library persists across restarts; the timeline is session-only and starts empty after reopening. Switching the active library will clear the timeline and load the newly selected library, without deleting or moving the previous library's files. The switch itself is planned in #24, not implemented yet.
- Development uses the project-root `library/` folder, with one folder per song. The installed app is configured to default to `Documents/Sound Shenaniganz/library`; a setting for choosing a different location is planned in #24. The existing installed package predates this feature.
- Use a versioned JSON index in the library, with stable IDs and relative file references. SQLite was considered but deferred: a small local library does not currently need its added database dependency. This is a decision for the present scope, not a claim that songs can never have relationships.
- Remove the per-song output-folder picker. Separation saves stems to the library and does not automatically add them to the timeline. The user chooses when and which stems to add.
- Existing WAV stems can be imported as a folder or selected files. Import copies them into a new library song folder, leaving originals untouched. Familiar stem names are recognized; unfamiliar WAVs are shown for manual type assignment instead of being guessed.
- Store editable title and artist, duration when available, and stem information. Separation reads source audio tags when possible, falling back to the filename. Imported stems use the user's selected song name and may supply artist and duration from the first stem. BPM/key analysis before adding stems, persistent corrections, and whole-song analysis reuse remain #22.
- Warn about likely duplicates and let the user keep both. Matching names are only possible matches; identical source audio or matching available stem files can be identified by content. Different source filenames with matching embedded titles are not always recognized as name duplicates.
- Remove-from-library and delete-files are intended as separate actions; exclusions should survive scans. Missing stems should be visible and relinkable. These are planned in #23, not currently available.
- Batch processing remains deferred in #5. Automatic session restoration, cloud sync, automatic moving of a library when switching, and SQLite migration are outside the current library specification. Manual UI testing has not yet been reported by the user.

## Implementation and verification

- The shared local library service is in `server/library.ts`, used by both the Vite and Electron servers. It scans song folders, maintains the JSON index, serves stems by ID, and handles imports and metadata. The Electron renderer stays sandboxed; the service checks local requests.
- The library UI supports searching, expanding songs, selecting stems, Add all, editing title/artist, importing WAV files/folders, and assigning unidentified WAVs. See `app/Library.tsx` and `app/LibraryImport.tsx`.
- Separation now saves through the service. Duplicate warnings distinguish matching names from identical source audio. A failed save can be retried without rerunning separation, and usable partial stems survive a processor failure. `ffprobe` supplies metadata when available; failures are reported.
- Imports use temporary files, validate WAVs, warn on matching names or byte-identical available stems, and copy completed files into a new library song folder without overwriting originals. Partial import failures are reported while successful stems remain available.
- Latest full suite after #21: **54 passed, one opt-in GPU test skipped**. `npm run build` and `npm run desktop:test` passed. A separate real GPU separation-to-library test passed during #20. The code review fixes covered missing-ID retention, safe copies, partial results, and index reconciliation.
- The Electron smoke test exercised the development Electron app with an isolated temporary library. The installer and packaged app have **not** been rebuilt and manually tested with the new library changes. Earlier packaged tests below describe the older build only.

## Next steps: user UI verification

Start the current development app in PowerShell from the project root:

```powershell
cd C:\Users\Mrdjan\Documents\workspace\songs-shenaniganz
npm run dev
```

Open the exact Local URL printed by the new server in Chrome or Edge and leave the terminal open. Another server may already be using the usual port. Do not use the old installer to judge the new library feature.

1. **#19 — Browse and use the library.** The local library currently contains `Gimme Shelter`, `sisqo`, and `woke`. Search for a song, expand it, select one stem and choose **Add selected**. Then choose **Add all** and check that the first stem was not duplicated. Play and export a WAV; listen to the export. Reload and verify the library remains while the timeline is empty.
2. **#20 — Separate into the library.** Choose an MP3, WAV, or FLAC and select **Separate song**. Confirm there is no output-folder picker, the song and stems appear in the library, and the timeline remains unchanged. Edit the title/artist, reload, and verify the edit persists. Select the same original file again and verify the identical-audio warning lets you cancel or keep another copy. Check embedded title/artist if the source has tags.
3. **#21 — Import and identify.** Use a copy of an existing WAV stem folder outside the library. Choose **Import song folder** or **Import stem files**, enter a song name, assign any unrecognized stem types, and import. Confirm the new library entry persists after reload, the timeline is unchanged, and the original files are still present. Try importing the same set again and check the duplicate warning. For discovery, place a copy of a WAV named `lead.wav` inside a library song folder, reload, expand that song, and use **Needs identification** to assign a type.
4. Ask the user what passed and what felt awkward. Address failures before deciding whether #19–#21 are ready to close. Automated checks do not replace the user's UX assessment.
5. Continue with #22, #23, and #24 according to priority after verification. #22 should analyze all available library stems before timeline selection and preserve manual corrections; #23 handles missing/removal/deletion; #24 adds library location switching and clears the timeline on a successful switch.
6. Before distribution, rebuild the Windows installer from the final lockfile and verify clean install/uninstall, offline first launch, native dialogs, library persistence, separation, playback, and export without development tools. Review dependency advisories and licenses, signing, and package size. Apple Silicon packaging and MPS still need real-Mac validation.

---

# Historical handoff: matching, CPU fallback, and Electron

Last updated: 2026-12-14. This section is retained for background; branch, issue status, verification, and next steps may be superseded by the current handoff above. For the earlier matching implementation in more detail, see `What_happend.md` if that local handoff is still available, and see the Git history and `docs/matching.md`.

## Historical repository state

- Branch: `feat/opencode`, at `cfd5674` (`chore: deleted stranded file`). At the time of writing it matched the local `origin/feat/opencode` tracking ref and the working tree was clean before creating this document.
- `6157e8a` (`feat/Electron`) contains the Electron implementation. `e8db11a` adds CPU and Apple GPU separation options. Earlier commits implement song analysis and matching.
- `mrdjan_bog.wav` was added in `6157e8a` and deleted from the working tree in `cfd5674`; its contents remain in Git history, including any remote that received those commits. Do not rewrite shared history without the user's direction.
- Model weights, Python environments, test audio, build outputs, and the installer live under ignored `media/` and are not included in Git. A fresh checkout will need the setup steps in `docs/desktop.md` before it can rebuild or run the desktop processor.

## Goal and matching features

The user's goal is to create mashups, for example combining a Dr. Dre backing with another artist's vocal. The music friend's advice was to match BPM, align beats and phrases, check musical keys, and try small pitch changes on either the vocal or the pitched instrumental parts. A change of around two or three semitones is a starting guideline, not a guarantee of good sound. Drums should normally retain their original pitch; bass and other pitched parts of a shifted instrumental should move together.

The branch already implements source-song BPM/key/beat analysis with manual corrections, reference tempo matching, beat alignment and snapping, and key recommendations with vocal-only and whole-song-except-drums scopes. It uses Pedalboard/Rubber Band for host-side stretching and pitch shifting. Processed buffers are used by playback and WAV export; originals remain available for revert. See `docs/matching.md` for engine measurements and limitations. These features have been marked verified by the user, but the separate end-to-end real-song listening and documentation work in #16 remains open.

## Historical GitHub issue snapshot

Issue states were refreshed from GitHub during this handoff. The user explicitly confirmed and requested closure of #8 and #11–#15; all six were closed as completed.

- Closed: [#2](https://github.com/mrdja026/sound-shenaniganz/issues/2), [#3](https://github.com/mrdja026/sound-shenaniganz/issues/3), [#4](https://github.com/mrdja026/sound-shenaniganz/issues/4), [#6](https://github.com/mrdja026/sound-shenaniganz/issues/6), [#7](https://github.com/mrdja026/sound-shenaniganz/issues/7), [#8](https://github.com/mrdja026/sound-shenaniganz/issues/8), and [#11](https://github.com/mrdja026/sound-shenaniganz/issues/11)–[#15](https://github.com/mrdja026/sound-shenaniganz/issues/15).
- Open: [#16: validate matching on real songs](https://github.com/mrdja026/sound-shenaniganz/issues/16), [#9: complete and validate the reference-inspired workflow](https://github.com/mrdja026/sound-shenaniganz/issues/9), [#5: batch processing](https://github.com/mrdja026/sound-shenaniganz/issues/5) (labelled `deferred`), and umbrella specs [#1](https://github.com/mrdja026/sound-shenaniganz/issues/1) and [#10](https://github.com/mrdja026/sound-shenaniganz/issues/10). #9 lists #5 and #8 as blockers; #8 is now closed, while #5 remains open.

## Device selection and investigation

The app uses Demucs `htdemucs_6s` to produce vocals, drums, bass, guitar, piano and other. The local processing code supports automatic selection of NVIDIA CUDA, Apple MPS, or CPU, and automatic GPU inference failures retry on CPU. Explicit GPU mode fails instead of silently falling back. Apple MPS support has not been tested on an actual Mac.

```powershell
npm run dev                         # automatic device selection
npm run dev -- --device=cpu         # force CPU
npm run dev -- --device=gpu         # force supported GPU
```

The startup script puts the selection in `SHENANIGANZ_DEVICE`; the Vite separation service passes it to `validate_gpu.py`. The browser displays progress received from the local service; it does not print separation progress in the terminal.

The user reported seeing `Using device: CUDA` after intending to run CPU mode. We checked the full flag path and submitted real requests to two servers: the existing server at port 5173 reported CUDA, while a newly started CPU server at port 5174 reported CPU. This established what each server actually did, but did not prove why the original 5173 server was configured for CUDA. After starting a fresh CPU server at 5173 and testing a real separation request, the user confirmed CPU mode worked. If this recurs, check the exact Local URL printed by the latest server and which server owns the browser tab; Vite chooses another port if one is occupied.

On this Windows machine (14th-generation Intel CPU and RTX 4080 SUPER), the same 249.24-second song took 33.23 seconds on CPU and 5.01 seconds on CUDA using the same model and settings. Both produced all six stems; the CPU and GPU vocal files had the same frame count and a small numerical RMS difference of about 0.000077. The timer included decoding, inference and WAV writes but excluded process startup and checkpoint loading. These are single-run numbers for this powerful machine, not a promise for slower computers. See `docs/separation-models.md`.

## Electron packaging

The user chose a **self-contained installer** so listeners do not need to set up Python. The Windows package includes the frozen processing runtime, FFmpeg/ffprobe, and the model checkpoint. Electron starts a private loopback service and loads the built interface; the renderer uses sandboxing, context isolation and no Node integration. The model and Numba cache are stored in the user's application data directory. Local browser development remains supported.

Important implementation locations:

- `desktop/main.cjs`: Electron lifecycle, window, local service setup, bundled resource paths, writable user data, and permissions.
- `desktop/server.ts`: loopback HTTP server, built frontend assets, and existing separation/analysis/transform routes. It is bundled to ignored `desktop/server.cjs`.
- `desktop/processor.py`: frozen processor entry point; dispatches to the existing Python CLIs. `server/python.ts` chooses between the normal Python environment and packaged processor and tracks child processes.
- `scripts/build-processor.mjs`: creates the PyInstaller runtime and copies FFmpeg binaries. `scripts/desktop-smoke.cjs` exercises the Electron app. `docs/desktop.md` documents the clean environment and build commands.

The current Windows installer is `media/desktop-release/Sound Shenaniganz Setup 0.1.0.exe` (2,102,809,765 bytes, roughly 1.96 GiB). It is unsigned. The CUDA-enabled PyTorch wheel is large, which drives the installer size. The unpacked app is in `media/desktop-release/win-unpacked/`.

An early attempt to freeze the pre-existing `media/bench-env` was stopped because that environment inherited unrelated system packages, including system-wide PyTorch. Instead, `media/desktop-env` was created without system site packages and populated with the required CUDA PyTorch, Demucs, analysis, transform and PyInstaller dependencies. See `docs/desktop.md` for exact versions and commands. The build also copied the available local FFmpeg and ffprobe executables.

## What was verified

- `npm run build` passed. The browser suite reported 43 passed and one GPU opt-in test skipped. The Python separation test suite passed four tests, including real CPU and CUDA synthetic runs.
- `npm run desktop:test` opened the Electron window in a hidden test and confirmed that the directory and save picker APIs exist.
- `npm run desktop:test-processor` exercised real CPU separation, key analysis and audio transformation through the Electron local service.
- `npm run desktop:test-packaged` exercised the **unpacked packaged app** with Python removed from PATH: it produced six CPU stems and returned successful analysis and transform responses. `npm run desktop:test-packaged-gpu` did the same on CUDA.
- A Windows NSIS installer was built successfully. The installer itself was **not** run through a clean install/uninstall test, and the native directory and save dialogs were **not** manually exercised. API availability alone does not prove the dialogs and full save/export flows work.
- The production-dependency npm audit reported zero vulnerabilities. The full build-tool audit reported 12 advisories (11 moderate, one high in a `tar` build-time dependency); `npm audit fix` did not eliminate them. Reassess current advisories and safe compatible fixes before distribution. The built installer was produced before the later audit-fix dependency changes, so rebuild and retest it against the final lockfile.

## Historical suggested next steps

1. On Windows, rebuild the installer from the current lockfile, then test a clean install and uninstall. Exercise real native song/folder selection, saving all stems, importing and mixing them, and WAV export; confirm no preinstalled Python, Node, FFmpeg or development checkout is required. Test offline first launch to verify the bundled model is used.
2. On the available Apple Silicon Mac, build a native runtime and desktop package following `docs/desktop.md`; test automatic MPS selection, CPU fallback, memory/speed, file dialogs, playback/export, and packaging. Do not claim Mac support validated until this is done. Signing and notarization also remain unresolved.
3. Complete #16: use at least two real source songs, verify their BPM/key/beat detections, create and listen to a matched mix, check artifacts and harmony, and compare exported audio with playback. Update the glossary and POC documentation as required by the issue.
4. Review the build-time security advisories, bundled FFmpeg/Pedalboard and other dependency licenses, installer signing, and whether the roughly 2 GB download size is acceptable before distributing the app.

For normal development and checks, use `npm run dev`, `npm run build`, and `npm test`. For desktop build and validation, follow `docs/desktop.md` rather than copying this machine's existing Python environment. Windows sometimes rejected sandbox-created commands with `CreateProcessWithLogonW failed: 1909`; an authorized outside-sandbox command worked when that happened.
