# Big Update: from stems to saved mashups

**Snapshot:** 16 December 2026, morning (Europe/Budapest). This documents the work completed roughly over the preceding 12 hours, centered on the clip-arrangement and workspace specification in [#27](https://github.com/mrdja026/sound-shenaniganz/issues/27). The implementation is on the local `feat/BigUpdate` branch; it has not been pushed to GitHub.

The aim is a focused mashup app: choose the vocal, drums, guitar, or other stems you need from different songs; arrange passages; match them; save the result; and export it. The original audio stays intact.

**About the screenshots:** These are actual application screens captured headlessly. The worked example below uses real local stems; the other screenshots use short, synthetic WAV files. All displayed analysis values are mocked. The screenshots are not evidence of real-song analysis, separation quality, listening quality, or a packaged build. The library screenshot includes the local, **uncommitted** library redesign. Other screenshots show the current local application, which includes that redesign.

## A real-stem mashup in progress

The example below uses copies of three stems from the local library: **Gimme Shelter** drums, **woke** vocals, and **Deep Purple – Highway Star** guitar. The test trimmed the stems into passages, placed them independently, duplicated the vocal passage, and saved and reopened an isolated workspace. The colored rows and waveforms are from those real stems.

![A worked mashup with Gimme Shelter drums, woke vocals, and Highway Star guitar](images/big-update/07-real-mashup-demo.png)

![Analysis cards for the three example songs](images/big-update/08-real-mashup-analysis.png)

This is a **staged visual demonstration**, not a finished or listener-approved mix. The BPM and beat information in this example is mocked, and no tempo or key match was applied; the screenshot must not be read as a real analysis of the songs. The test did not assess musical fit or playback quality. It runs against a temporary library and workspace, leaving the originals and your existing saved workspace untouched.

To reproduce the one-off demo on the development machine, with those three songs already present in `library/`:

```powershell
$env:TEST_REAL_LIBRARY = '1'
npm.cmd test -- --workers=1 tests/demo-real-library.spec.ts
```

The test copies the three full WAV stems to an isolated temporary library, so it needs several hundred MB of temporary disk space. It is skipped in normal test runs. Its example workspace is temporary and is removed when the test server shuts down; the screenshots remain in `docs/images/big-update/`.

## The library and analysis

The persistent library is the starting point: separated stems can be saved there, existing WAVs can be imported, and songs can be searched and expanded. Add all available stems or select only the ones you need. These library foundations were implemented earlier, in [#19](https://github.com/mrdja026/sound-shenaniganz/issues/19), [#20](https://github.com/mrdja026/sound-shenaniganz/issues/20), and [#21](https://github.com/mrdja026/sound-shenaniganz/issues/21); their issues were closed during this period.

![The redesigned stem library with a song expanded](images/big-update/01-library.png)

[#22](https://github.com/mrdja026/sound-shenaniganz/issues/22) added whole-song analysis **in the library**, before you choose stems for a mix. It shows BPM, key, confidence and errors, allows manual corrections and retry, and carries the whole-song analysis into the timeline even when only some stems are selected. Analysis is an estimate; the displayed confidence and the result should be checked by ear.

The default separator still produces six categories: vocals, drums, bass, guitar, piano, and other. It does not separately identify a guitar solo, lead versus rhythm guitar, or individual singers. For the model choice and its limitations, see [separation model notes](separation-models.md).

## Arrange the parts you actually want

[#28](https://github.com/mrdja026/sound-shenaniganz/issues/28) and [#29](https://github.com/mrdja026/sound-shenaniganz/issues/29) turned whole stems into editable **clips**. A clip is a passage of a stem with its own position on the shared timeline.

![Timeline with separate vocals, drums and guitar tracks](images/big-update/02-timeline.png)

- Trim either end, extend back into the original audio, and move a clip independently.
- Split a clip, duplicate a passage, or delete a clip. The last clip's removal removes its empty track; the stem can be added again.
- Clips from different stems can overlap. Clips from the same stem cannot overlap, avoiding accidental double playback.
- Clips on one stem share its volume, mute, and solo controls. Edits are non-destructive; the source WAV is not rewritten.
- Playback and WAV export use the same clip ranges, offsets, controls, and short automatic edge fades.

Select a passage to reveal its controls. Its editor also accepts exact source and timeline positions:

![Clip editor with timeline and source range controls](images/big-update/03-clip-editor.png)

[#30](https://github.com/mrdja026/sound-shenaniganz/issues/30) added zoom, horizontal scrolling, a full-arrangement view, and beat snapping for movement and trimming. Snapping is on by default when a beat grid is available and can be turned off. The transport and workspace controls remain accessible while navigating the timeline.

[#31](https://github.com/mrdja026/sound-shenaniganz/issues/31) added session undo and redo for arrangement edits. A new edit after undo clears the redo path. History is not saved across workspace reopen; adding or reassigning stems and changing matching can also clear it.

## Match tempo, key, and beats without losing the passage

The first source song is the reference. The analysis panel displays the tempo, key, beat grid and confidence used for matching; detections can be corrected manually.

![Analysis panel showing a reference song and a second song's proposed tempo match](images/big-update/04-matching.png)

[#33](https://github.com/mrdja026/sound-shenaniganz/issues/33) made matching work with arranged clips:

- A tempo change keeps the intended source passage and timeline start while changing its duration. If the result would overlap another clip of the same stem, the operation is refused rather than silently moving or removing audio.
- Key matching uses the existing scope choices; drums are not pitch-shifted.
- Beat alignment shows a proposed movement and is applied only when requested. Whole-song alignment preserves relative positions.
- Playback and export use the processed audio and corresponding clip ranges. Matching can be reverted, subject to the same overlap safety checks.

Matching recomputes audio locally. Analysis is probabilistic, and large tempo or pitch changes can introduce audible artifacts. The screenshots' analysis values are mocked; they are not a demonstration of detection accuracy.

## Save and reopen a mix

[#32](https://github.com/mrdja026/sound-shenaniganz/issues/32) added local named workspaces. An Untitled workspace is created automatically; edits autosave every 10 seconds, and **Save workspace**, **Save as**, **New workspace**, and the selector provide explicit control. The most recently selected workspace reopens on launch.

![Workspace selector and save controls](images/big-update/05-workspace.png)

Workspaces keep clip positions and source ranges, stem controls, song information, and relevant matching settings. They are local references to library audio, not portable packages containing the audio itself. Directly added WAVs must be imported into the library before saving. Save and switch failures leave an error visible and protect unsaved edits.

[#34](https://github.com/mrdja026/sound-shenaniganz/issues/34) added restoration of tempo, key and beat decisions. Reopening a matched workspace recomputes processed audio from the original stems, shows progress, and keeps saved data available if processing fails. Switching and save failures are covered by integration tests.

## Recover missing or replaced stems

[#35](https://github.com/mrdja026/sound-shenaniganz/issues/35) keeps a missing stem and its saved passages visible while unaffected tracks can still be used. The library can relink the shared stem, so workspaces that reference it can recover.

![Timeline showing a missing vocal passage while the other tracks remain available](images/big-update/06-missing-stem.png)

Before accepting different replacement audio, the app shows identifying information, duration, and affected workspaces and asks for confirmation. Passages beyond a shorter replacement stay visible as unavailable rather than being silently truncated. Existing changed files are preserved. For a legacy workspace whose original passage duration was never saved, using the full replacement requires an explicit choice for that workspace.

## What remains

- **RAM and restoration time:** [#37](https://github.com/mrdja026/sound-shenaniganz/issues/37) tracks the reported RAM spike when reopening matched workspaces. A headless diagnostic observed three simultaneous transform requests for a three-stem song; it used a mocked processor and did not measure actual RAM. Profiling and optimization remain open.
- **Hands-on and release validation:** [#36](https://github.com/mrdja026/sound-shenaniganz/issues/36) and the older [#9](https://github.com/mrdja026/sound-shenaniganz/issues/9) remain open for real-song listening, workflow and packaging checks, and target-hardware validation. Automated tests and these screenshots do not replace them.
- **Deferred library work:** [#23](https://github.com/mrdja026/sound-shenaniganz/issues/23) remains open, including the documented check-to-delete race; [#24](https://github.com/mrdja026/sound-shenaniganz/issues/24) covers switching library sources. [#5](https://github.com/mrdja026/sound-shenaniganz/issues/5), batch processing, is also deferred and its remaining scope needs checking.
- **More detailed separation:** Additional models and separate instrument categories are not part of this update. They require their own evaluation, particularly for quality, overlap, VRAM, and RAM usage.

## Verification recorded so far

After integrating #35, the full automated suite passed **154 tests**, with one opt-in GPU test skipped. An additional targeted matched-workspace replacement test passed afterward, and the production build passed. The subsequent local library redesign passed 24 targeted library and recovery tests and a production build. These are historical results from the work session, not a fresh full-suite run for this document. No fresh manual listening or clean installer/uninstaller validation was performed for this update.
