# Multi-song stem mixing proof of concept

## Problem Statement

A listener wants to take several songs apart and interactively combine their components, but needs a way to separate, align, audition, and export the resulting mix without manually managing a digital audio workstation.

## Solution

A locally run Windows application separates selected source songs into stems and presents them together on a shared timeline. The user aligns songs, controls individual stems, and exports the audible mix. A successful proof combines at least two songs, produces useful stems including guitar, and exports a mix the user is happy to hear.

## User Stories

1. As a listener, I want to select one or more WAV, MP3, or FLAC source files so that I can separate my songs.
2. As a listener, I want to select a folder of source songs so that I can add a batch conveniently.
3. As a listener, I want duplicate source files detected by content and skipped so that I do not process the same song twice.
4. As a listener, I want a tested default separation model so that I can process songs without choosing a model.
5. As a listener, I want missing models downloaded with progress so that setup is manageable in the application.
6. As a listener, I want songs processed sequentially so that they do not compete for GPU memory.
7. As a listener, I want queued, processing, completed, and failed statuses so that I can follow a batch.
8. As a listener, I want vocals, drums, bass, guitar, and other stems so that I can combine sounds from different songs.
9. As a listener, I want imperfect results available with a warning so that I can decide whether they are useful.
10. As a listener, I want errors for failed songs and successful results imported after the batch finishes so that one failure does not discard the rest.
11. As a listener, I want detailed local logs and an activity view so that I can understand progress and diagnose errors.
12. As a listener, I want a chosen output folder with a subfolder per song so that I can find and reuse generated stems.
13. As a listener, I want to import existing WAV stems from folders or individual files so that I can reuse previous results.
14. As a listener, I want to assign individual imported stems to a source song so that files can be grouped correctly.
15. As a listener, I want to add original songs and existing stems to an open timeline so that I can build a mix incrementally.
16. As a listener, I want stems grouped by sound and labeled and colored by source song so that I can compare corresponding sounds.
17. As a listener, I want waveforms and a shared playhead so that I can see and hear the relationship between stems.
18. As a listener, I want playback, pause, and seeking so that I can audition any point in the mix.
19. As a listener, I want mute, solo, and volume for each stem so that I can choose and balance the sounds I hear.
20. As a listener, I want multiple soloed stems to play together and existing mutes restored when solos are cleared so that I can compare sounds.
21. As a listener, I want to move all stems from one source song together by dragging or entering a time so that I can align songs precisely.
22. As a listener, I want songs to retain their original speed so that playback is not automatically tempo matched.
23. As a listener, I want additions to reset the timeline and pause at zero so that I can start the updated mix manually.
24. As a listener, I want to remove a song and its stems while retaining generated files so that I can revise the mix without losing work.
25. As a listener, I want an output meter and clipping warning so that I can adjust volumes myself.
26. As a listener, I want to export the audible mix as WAV to a chosen location so that I can listen outside the app.
27. As a listener, I want export to respect alignment, volume, mute, and solo and end at the last audible stem so that it matches the mix I hear.
28. As a listener, I want a fresh timeline on reopening, with generated stems available for reimport, so that session persistence is unnecessary for this proof.

## Implementation Decisions

- React and TypeScript SPA built with Vite, with a local host-side processing service where necessary; no Docker.
- Target Windows with an RTX 4080 Super (16 GB VRAM), 64 GB RAM, and a 14th-generation Intel CPU.
- Integrate UVR or a compatible UVR-supported separation workflow; validate model availability, integration, GPU performance, and guitar quality before selecting the default. Five useful stems cannot be assumed for every recording.
- Preserve whole-song timing within a source song; offsets are nonnegative and apply to all its stems. No original mixed reference track.
- Multiple stems from different source songs can sound together. Adding material resets the shared playhead and pauses it.
- Use a detailed dark timeline inspired by the supplied reference, including waveforms, transport, track controls, and relevant meters and labels. Decorative indicators must not imply unavailable analysis.
- Keep model download, batch processing, errors, and export activity visible and logged. Do not automatically reduce output volume.
- Content-based duplicate detection applies to source files; a renamed byte-identical file is skipped. Matching differently encoded copies remains an open technical question.

## Testing Decisions

- Prefer external behavior through the application boundary, with replaceable processing and file-system dependencies for predictable failure and success scenarios. Test the synchronized audio engine at its public interface where browser-level checks cannot reliably establish timing or exported samples.
- Cover batch ordering, partial failure, duplicates, import assignment, reset behavior, individual controls, alignment, clipping indication, and exported audio against the audible mix.
- Validate real model download and GPU separation on the target hardware using representative songs; listen to the guitar results and measure time and memory. UI checks should cover the reference-inspired layout and interaction.
- There is no existing application or test suite to use as prior art.

## Out of Scope

Session persistence, automatic tempo detection or matching, splitting songs into verses or phrases, independent stem alignment, original-song reference tracks, MP3 export, and Docker.

## Further Notes

The model's quality and ability to provide all requested stems are unresolved and need an early practical test. An incomplete output should be surfaced clearly; processing failures must be logged and must not prevent successful songs from loading.
