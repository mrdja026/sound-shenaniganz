## Problem Statement

Adding separated songs to a mix is cumbersome: the listener must pick an output folder and manage stem files manually each time. Useful stems are not presented as a reusable collection after restarting the application. The listener needs a simple, persistent library and a fresh timeline for each session, in both local development and the installed desktop app.

## Solution

Provide a searchable library of source songs, each with its separated stems and useful metadata. Separate new songs directly into the active library, import existing stems, and discover recognizable stems placed in library folders. A listener can add all available stems from a song or select individual stems. Opening the app shows the library with an empty timeline; switching the library source clears the timeline and loads the new library.

## User Stories

1. As a listener, I want to choose a source song and separate it without choosing an output folder, so that adding music requires fewer steps.
2. As a listener, I want successful separated stems saved in the active library, so that I can reuse them later.
3. As a listener, I want separation to leave my timeline unchanged, so that I can choose when and which stems to mix.
4. As a listener, I want to import existing stems into the library, so that prior separation work remains useful.
5. As a listener, I want imported stems copied into the library, so that moving the original files does not break the library.
6. As a listener, I want files already placed in song folders discovered on scan, so that I can maintain the library outside the app.
7. As a listener, I want familiar stem names recognized automatically, so that adding existing songs is easy.
8. As a listener, I want ambiguous or unrecognized files flagged for manual identification, so that they are not silently misclassified.
9. As a listener, I want a searchable list of songs grouped with their stems, so that I can find music quickly.
10. As a listener, I want to expand a song to see and select its stems, so that I can choose the sounds I need.
11. As a listener, I want an Add all action and a way to add selected stems, so that I can build a mix efficiently.
12. As a listener, I want already-added stems skipped when I add more from the same song, so that I do not accidentally duplicate them.
13. As a listener, I want the library preserved after closing and reopening, so that I do not have to reimport my songs.
14. As a listener, I want reopening the app to start with an empty timeline, so that I can create a fresh mix.
15. As a listener, I want a default library location without configuring it on each use, so that getting started is simple.
16. As a listener, I want to select another library folder in settings, so that I can work with a different collection.
17. As a listener, I want switching libraries to clear the timeline and show the selected library, so that I start with a fresh mix for that collection.
18. As a listener, I want switching libraries to leave the previous library's files intact, so that my collection is not lost.
19. As a listener, I want title and artist filled from available audio tags, so that I can recognize songs without typing everything.
20. As a listener, I want a filename fallback when tags are unavailable, so that untagged songs are still identifiable.
21. As a listener, I want to edit title and artist, so that I can correct incomplete or inaccurate metadata.
22. As a listener, I want to see duration and available stems, so that I know what is usable.
23. As a listener, I want BPM and key analyzed using all available stems when a song enters the library, so that I can judge compatibility before adding it to a mix.
24. As a listener, I want uncertain or failed analysis clearly shown and retryable, so that an estimate is not mistaken for a fact.
25. As a listener, I want to correct BPM and key, so that I can use reliable values in the matching workflow.
26. As a listener, I want partial separation and import results retained with warnings, so that I can use the stems that succeeded.
27. As a listener, I want missing stems marked and a way to locate them, so that files moved outside the app can be recovered.
28. As a listener, I want a warning for likely duplicate audio but the choice to keep both, so that different versions remain possible.
29. As a listener, I want matching names treated as possible duplicates, not proof of identical audio, so that unrelated recordings are not merged.
30. As a listener, I want to remove a song or stem from the library without deleting its audio, so that I retain the files.
31. As a listener, I want removed entries to stay excluded from automatic rescans until explicitly reimported, so that they do not immediately reappear.
32. As a listener, I want a separate confirmed action to delete library audio, so that deletion is deliberate.
33. As a listener, I want errors and recoverable failures reported, so that I can keep using other songs.

## Implementation Decisions

- In development, use a library directory at the project root. The packaged app defaults to a Sound Shenaniganz library under the user's Documents directory, and the active folder is configurable and remembered. Resolve paths explicitly: the desktop process changes its working directory and the installed app has no project root.
- A library contains one directory per source song, its stem files, and a versioned JSON index. Store portable references relative to the library root where practical; distinguish library identity, song identity, and stem identity from editable names. Support duplicate titles and separate versions without overwrites.
- Persist metadata, stem membership, analysis and manual corrections, and scan exclusions. Write the index safely against interruption and report unreadable or invalid data without silently discarding it. Do not treat absence of an index as permission to erase audio.
- Reconcile the active folder on startup and after relevant library operations. Discover recognizable stem files within song folders, present unknown files for manual identification, mark missing files and support relinking. Preserve exclusions during scans and allow explicit reimport. Avoid overwriting external files or user's metadata during reconciliation.
- Import copies audio into the library. Separation writes results to the library without requiring an output-folder picker and without adding them to the timeline. Keep usable partial results visible with warnings. Source tags populate title and artist when available, with a filename fallback; fields are editable.
- Detect duplicates using available audio evidence, distinguish matching names from confirmed identical content, and let the listener choose whether to keep both. This supersedes the unconditional duplicate-skip policy in the earlier proof-of-concept spec for this workflow.
- Analyze each library song using its available stems, independently of timeline selection. Preserve confidence, unknown/failure states, beat data required by matching, and user BPM/key corrections. Reanalyze or mark results stale when the underlying stem membership or content changes; do not silently overwrite manual corrections. When selected stems are added, carry the appropriate whole-song analysis into matching rather than silently replacing it with a vocal-only estimate.
- The library view supports search, expandable song groups, per-stem selection and Add all. Adding previously loaded stems is idempotent within the current timeline, while different recordings remain distinct. Existing playback, offsets, matching, export and their established add/reset behavior remain functional.
- Switching the active library clears the timeline and loads the new library without moving or deleting the previous library. If switching fails, report the error and retain a usable prior state; do not silently lose the current library.
- Remove from library retains files and persists an exclusion; deleting files is a distinct explicitly confirmed action limited to the intended library content. Relinking and deletion must not operate on unrelated files.
- Use a shared local library service accessible by the existing development and desktop host service, preserving the Electron sandbox and local-only trust boundary. Do not expose arbitrary filesystem access to the renderer.

## Testing Decisions

- Prefer externally visible behavior over tests of internal data structures. Use existing Playwright application tests and desktop smoke tests as prior art, with temporary library directories and representative small audio fixtures.
- At the library service boundary, verify persistence across restarts, import copying, index recovery, scan and exclusions, missing/relinked files, name collisions, duplicate decisions, metadata edits, analysis invalidation, folder switching and safe deletion. Simulate partial failures and interrupted writes where meaningful.
- At the application boundary, exercise separation-to-library without timeline insertion, search and expansion, add-all and selected-stem flows, duplicate prevention, warnings, metadata corrections, timeline clearing on switch and existing playback/export behavior. Mock costly separation and analysis as in existing tests, while retaining representative real integration checks.
- Run a packaged Electron integration check using a temporary writable library: create/import, restart and verify persistence with an empty timeline, then switch libraries. Confirm the runtime needs no development checkout or writable install directory. Exercise native folder selection where feasible.

## Out of Scope

- Restoring a mix, timeline or processed buffers across restarts.
- Batch separation, cloud synchronization, multiple simultaneous library sources, automatic file migration when switching sources, and a SQLite migration.
- Guaranteeing perfect metadata or musical analysis, audio fingerprint matching across all encodings, or automatically deleting source files outside the library.

## Further Notes

This specification supersedes the proof-of-concept's per-separation output-folder choice and duplicate-skip behavior for the library workflow. Existing imported stems and the matching feature remain important prior art. The active timeline remains session-only.
