## Problem Statement

A listener wants to combine a vocal passage from one song with drums from another and guitar from a third. The current timeline moves whole source songs, so the listener cannot skip an intro, use just a chorus, repeat a passage, or place individual stem passages independently. Building an arrangement also takes time, but the current timeline is session-only. The listener needs a simple, focused mashup workflow, not a full digital audio workstation.

## Solution

Add stems from the persistent library to a shared timeline, then arrange individual clips from those stems. A clip can be trimmed, split, duplicated, moved and deleted without changing its original stem. Clips from one stem share controls and cannot overlap each other; clips from different stems may play together. Provide beat snapping, simple zoom, group movement, existing tempo/key matching and WAV export, with smooth clip edges. Save editable arrangements as local named workspaces, automatically and on demand, with clear recovery when saving or audio files fail.

## User Stories

1. As a listener, I want to add a whole library stem to the timeline, so that I can arrange it in context.
2. As a listener, I want to add selected stems from different songs, so that I can combine vocal, drums and guitar from different sources.
3. As a listener, I want the original stem to remain unchanged, so that I can reuse it.
4. As a listener, I want to trim the beginning of a clip, so that I can skip an introduction.
5. As a listener, I want to trim the end of a clip, so that I can stop at the passage I need.
6. As a listener, I want to extend a trimmed edge again, so that I can recover hidden source audio.
7. As a listener, I want to move an individual clip, so that its passage starts at the desired timeline position.
8. As a listener, I want clips from the same song to move independently, so that I can arrange its vocals and instruments separately.
9. As a listener, I want to split a clip, so that I can separate useful passages.
10. As a listener, I want to remove an unwanted middle passage, so that the remaining parts can be arranged independently.
11. As a listener, I want to duplicate a clip, so that I can repeat a chorus or other passage.
12. As a listener, I want to delete a clip, so that I can remove it from the arrangement without deleting audio.
13. As a listener, I want a stem's empty track removed when its final clip is deleted, so that the timeline stays tidy.
14. As a listener, I want to re-add that stem from the library, so that I can use it again.
15. As a listener, I want adding an already present library stem to skip it, so that I do not accidentally add a duplicate full stem.
16. As a listener, I want a single volume control for all clips of a stem, so that I can balance them simply.
17. As a listener, I want a single mute and solo control for a stem, so that I can audition its clips together.
18. As a listener, I want clips from different stems to overlap, so that their audio plays together.
19. As a listener, I want same-stem clips prevented from overlapping, so that I do not accidentally double the sound.
20. As a listener, I want a dragged clip to stop at another clip from that stem, so that neither is unexpectedly moved or removed.
21. As a listener, I want a short automatic fade at clip edges, so that cuts do not click.
22. As a listener, I want snapping to the beat grid enabled by default, so that clips are easier to align musically.
23. As a listener, I want a visible snap toggle, so that I can make adjustments between beats.
24. As a listener, I want to zoom in and out and scroll horizontally, so that I can work on precise passages.
25. As a listener, I want to return to the full arrangement view, so that I can see the overall mix.
26. As a listener, I want to seek and use the main play/pause controls to audition an edit, so that I can hear it in context.
27. As a listener, I want clip-specific controls shown when I select a clip, so that the interface stays focused.
28. As a listener, I want to move all clips from a source song together, so that I can align its parts without losing their relative positions.
29. As a listener, I want beat alignment to show its proposed movement and require me to apply it, so that my arrangement does not shift unexpectedly.
30. As a listener, I want tempo changes to retain the same source passage, so that the selected words or notes remain in the clip.
31. As a listener, I want a clip's timeline start preserved during tempo changes, so that my placement is not silently changed.
32. As a listener, I want tempo changes that would cause same-stem overlap stopped with an explanation, so that I can resolve the conflict.
33. As a listener, I want source-song tempo and key matching to continue to work with clips, so that passages from different songs can be matched.
34. As a listener, I want the WAV export to match the arrangement I hear, so that I can share the finished mix.
35. As a listener, I want to undo and redo editing actions in the current session, so that I can correct mistakes.
36. As a listener, I want undo history to start fresh after reopening, so that workspaces stay simple.
37. As a listener, I want multiple named workspaces, so that I can keep separate mixes.
38. As a listener, I want a new Untitled workspace created automatically, so that I can begin immediately.
39. As a listener, I want workspaces autosaved every 10 seconds, so that I do not lose much work.
40. As a listener, I want an explicit Save action, so that I can save immediately.
41. As a listener, I want Save as to create a separately named copy and continue editing it, so that I can try alternatives without changing the original.
42. As a listener, I want a visible saving/saved state, so that I know whether my edits are persisted.
43. As a listener, I want the most recent workspace reopened automatically, so that I can resume quickly.
44. As a listener, I want to create, open and switch workspaces, so that I can choose a different mix.
45. As a listener, I want my clips, placement, stem controls and matching settings restored, so that I can continue editing.
46. As a listener, I want processed tempo/pitch audio recomputed as needed with progress, so that the workspace can remain small.
47. As a listener, I want a missing stem and its clips shown when a workspace opens, so that I can see what needs attention.
48. As a listener, I want to locate a missing stem and repair its shared library entry, so that other workspaces can use it too.
49. As a listener, I want a detailed warning before accepting a different replacement file, so that I understand its effect on sound, timing and other workspaces.
50. As a listener, I want clips beyond the end of a shorter replacement to stay visible and be marked unavailable, so that no part is silently lost.
51. As a listener, I want saving failures clearly and persistently shown while the workspace remains open, so that I can retry.
52. As a listener, I want a warning before closing or switching with unsaved changes, so that I can avoid losing work.
53. As a listener, I want local workspace files to reference library audio rather than copy it, so that saving does not duplicate large files.

## Implementation Decisions

- Use the established domain terms source song, stem, clip, library, workspace, sound group and shared playhead. A stem is source audio; a clip references a passage of that source and has an independent nonnegative timeline position. Several clips can refer to one stem.
- Add an entire selected stem initially. Trim edges, split, duplicate, move and delete clips non-destructively; allow restoring hidden source material within its available range. Keep all controls shared by clips of a stem. Delete the empty track when its last clip is removed. Skip library additions for a stem already on the timeline.
- Prevent same-stem overlaps in all operations, including move, trim, paste/duplicate and tempo changes. Dragging stops at the boundary of another same-stem clip. Clips from different stems can overlap. Preserve data and explain conflicts rather than silently deleting or moving other clips.
- Use a short automatic edge fade to avoid clicks, including in playback and export; no separate fade controls in the first version. Render and seek the same audible result as export, including silence, clip bounds, levels, mute/solo and processed audio.
- Retain a shared timeline and playhead, beat snapping on by default with a toggle, zoom in/out, horizontal scrolling and a full-arrangement view. Show selected-clip actions contextually; keep primary transport, saving and snap controls visible. Audition using the shared transport, not per-clip preview buttons.
- Retain source-song identity and whole-song analysis and matching. Keep whole-song group movement as an explicit action. Beat alignment is previewed and explicitly applied; preserve relative positions. Tempo processing retains source passage identity and clip timeline start, with changed durations; reject conflicts for user resolution. Preserve existing key-match scopes and drum pitch exemption. Do not overwrite library audio.
- Persist multiple named local workspaces, including stable library references, source ranges, timeline positions, stem controls and matching settings. Create an Untitled workspace, reopen the most recent one, autosave every 10 seconds, show save state, and provide explicit Save and Save as. Save as creates and activates a distinct copy. Flush pending edits when appropriate and warn before closing or switching if changes remain unsaved.
- Persist workspace state safely against interruption. Keep undo/redo for the current session only. Restore processing parameters and recompute processed audio when needed; show progress and avoid treating incomplete processing as a finished mix.
- Keep unavailable clips and their identity, positions and source ranges visible when files are missing or too short. Relinking repairs the shared library entry; show details and seek confirmation for a different replacement, including effects on other workspaces and duration limitations. Do not silently truncate clips. Coordinate with the existing library missing-file and relinking work.
- Workspace persistence can use a versioned JSON representation or a readily bundled local database such as SQLite. Decide based on concrete needs during technical design; do not migrate the library to a relational database solely for this feature. Workspaces reference local library audio and are not portable packages in this scope.
- Use the existing local development and sandboxed desktop architecture on Windows and Apple Silicon; do not introduce Docker. Preserve original audio and handle failures without losing unrelated songs or saved work.

## Testing Decisions

- Test externally observable behavior rather than internal implementation details. Prefer the fewest useful public seams and the existing browser, audio rendering, library-service and desktop smoke test patterns.
- The user confirmed two seams: application workflow for clip operations, state, saving/reopening, recovery and controls; and the audio playback/export boundary for exact timing, source ranges, overlaps, edge fades, matching and rendered output.
- Cover at least three source songs, independently arranged clips, same-stem collision handling, split/duplicate/undo, zoom/snap, group movement, tempo-change conflicts, volume/mute/solo and playback/export parity. Include realistic sample timing and meaningful audio assertions.
- Cover autosave timing and explicit save, Save as independence, restart and latest workspace, failure warnings and recovery, interruption-safe writes, missing/relinked/shorter files, processing recomputation, and preservation of the source files. Exercise the supported desktop environment with an isolated writable library/workspace.
- Validate the workflow with a listener using representative real music, including a vocal chorus, drums and guitar, and compare exported audio with playback. Automated tests do not establish subjective audio quality or UI ease of use.

## Out of Scope

- A general-purpose digital audio workstation, effects suite, advanced automation, per-clip volume/mute controls, or user-configurable fades.
- Portable workspace packages, cloud sync, collaboration and copying source audio into each workspace.
- Persisting undo history after reopening, per-clip preview buttons, or requiring a database migration.
- Batch separation and improving the quality of the separation model.

## Further Notes

- Prototype the timeline interaction if needed to establish that trimming, splitting, moving and selecting clips feel clean before committing to a detailed UI design.
- The existing whole-song timeline offsets, session-only timeline and no-arrangement scope are superseded where they conflict with this specification.
- The planned library handling for missing, removed, deleted and relinked stems and library-folder switching affect workspace restoration and should be coordinated when splitting this specification into implementation tickets.
- BPM/key detection and audio separation remain estimates; preserving the user's source and decisions matters more than claiming perfect automatic alignment.
