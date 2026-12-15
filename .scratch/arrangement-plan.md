# Implementation plan: clip arrangement and workspaces

Parent: #27. No prototype is planned. Ticket numbers below are draft identifiers, not GitHub issue numbers. Each slice should leave playback and export consistent, preserve existing user audio, and include appropriate tests at the app workflow and audio playback/export seams. Existing feature #22 is implemented on local main but its issue remains open; verify that implementation is available on the working branch before relying on it.

## A — Trim and place one clip per stem

**Blocked by:** None.

**What to build:** Add stems as full-length clips, trim either edge and move each clip independently; play, seek and export a mix of clips from different songs. This is the first end-to-end arrangement slice.

**Acceptance criteria:**

- [ ] Trim start/end non-destructively, restore hidden source audio within bounds, move clip independently with nonnegative timeline position, and see the waveform reflect its source range and placement.
- [ ] Playback, seek, pause/resume and WAV export use identical ranges, offsets, stem volume/mute/solo and short automatic edge fades; test sample timing, gaps, simultaneous clips and fade behavior.
- [ ] Existing whole-song movement remains usable and preserves relative clip placement. Add-all and selected-stem behavior remain intact, including skipping a stem already present.
- [ ] Existing tempo/key matching either respects source ranges and clip placement or is visibly unavailable for edited clips until ticket F; never silently lose or misplace audio.
- [ ] Meaningful application/audio tests and a representative desktop smoke check pass; original library files remain unchanged.

## B — Split, duplicate and delete clips safely

**Blocked by:** A.

**What to build:** Create multiple passages from a stem, repeat one, and remove clips while keeping the timeline uncluttered.

**Acceptance criteria:**

- [ ] Split selected clips, duplicate and independently move them, and delete clips; removing a stem's last clip removes its track and it can be added again.
- [ ] Same-stem clips cannot overlap through drag, split, trim/extend or duplication; a drag stops at the other clip's edge. Cross-stem overlaps are allowed. Conflicts are visible and no unrelated clip is lost.
- [ ] Stem controls affect all its clips; seek, playback and export accurately reflect cuts, gaps and edge fades. Tests cover boundaries, repeated passages, mute/solo and original file preservation.

## C — Zoom, snap and edit with a clean timeline

**Blocked by:** B.

**What to build:** Precisely navigate and edit clips while keeping common controls visible and clip actions contextual.

**Acceptance criteria:**

- [ ] Zoom in/out, scroll horizontally and return to the full arrangement without changing clip timing or playhead; waveform, markers and hit targets remain correctly aligned.
- [ ] Beat snapping defaults on, can be toggled off, and applies consistently to clip movement and trimming; unknown/unavailable beat grids have a clear, usable fallback.
- [ ] Selected-clip actions are discoverable without persistent per-clip control clutter; transport and snap remain accessible, and the layout accommodates the workspace save controls when ticket E adds them. Keyboard operation, focus, labels, narrow layouts and visible feedback are covered.
- [ ] Tests exercise zoom, scroll, trim and movement at nonzero viewport offsets and edge cases, including beat/no-beat situations and playback/export parity.

## D — Undo and redo arrangement edits

**Blocked by:** B.

**What to build:** Recover from clip and arrangement editing mistakes within the active session.

**Acceptance criteria:**

- [ ] Undo/redo move, trim, split, duplicate, delete and applicable group changes atomically, restoring clip identity, source range, placement and stem controls without violating overlap rules.
- [ ] A new edit after undo clears the redo branch; unavailable actions are clear. Session history starts fresh after reopening a workspace and never mutates source audio.
- [ ] Application tests verify playback/export after undo/redo and history boundaries, including deletion of the final clip and restoring its track.

## E — Save and reopen named workspaces

**Blocked by:** B.

**What to build:** Persist and restore an editable arrangement, automatically and on demand, with explicit failure recovery.

**Acceptance criteria:**

- [ ] Start in an automatically saved Untitled workspace, autosave changes every 10 seconds, show saving/saved/error state, and offer explicit Save, Save as, create/open/switch. Save as makes and activates an independent copy.
- [ ] Reopen the most recent workspace with source identities, clips, positions, stem levels/mute/solo and relevant UI-independent settings intact; preserve existing audio without duplicating library files. Handle existing direct-file/folder timeline inputs explicitly: persist safe references or offer library import, and never silently discard them.
- [ ] Protect writes against interruption, serialize concurrent saves, and handle invalid/unknown versions and read/write failures without overwriting the only usable copy. Keep unsaved edits open, allow retry, flush pending changes on switch/close where possible, and warn before losing them.
- [ ] Automated tests cover timers, save-as isolation, restart, same-name/collision handling, interrupted and failed saves, and independent local workspace files. Verify a packaged desktop workspace uses a writable user location without arbitrary renderer filesystem access.
- [ ] Choose and document versioned JSON or a bundled database based on actual needs; no automatic library database migration is required. Workspaces are local references, not portable audio packages.

## F — Match tempo, key and beat alignment with arranged clips

**Blocked by:** B. Verify the local #22 whole-song analysis implementation is present; do not make the GitHub issue's administrative closure a blocker.

**What to build:** Match and align arranged source passages without changing their intended source content or unexpectedly moving clips. Verify the local #22 whole-song analysis implementation is available on the working branch; its administrative closure is not a blocker.

**Acceptance criteria:**

- [ ] Preserve source passage identity and each clip's timeline start when tempo changes; update durations correctly and refuse atomically with a clear explanation if a same-stem overlap would result. Revert restores the prior result.
- [ ] Existing whole-song analysis, reference tempo, key scopes, drum pitch exemption and shared stem controls work with clips; grouping and separately positioned passages remain coherent.
- [ ] Show proposed beat-alignment movement and apply only after confirmation, preserving relative positions and refusing impossible nonnegative placement safely.
- [ ] Audible playback and WAV export use the same processed clip ranges, fades and timing; cover transformed audio, source-boundary mapping, errors, cancellation and conflicts. Cross-feature undo integration is verified in ticket I.

## G — Restore matching and safely switch workspaces

**Blocked by:** E, F.

**What to build:** Reopen a saved matched arrangement with the same source passages and predictable processing status.

**Acceptance criteria:**

- [ ] Save reference-song, tempo/key/beat decisions, corrections and clip data needed to restore the arrangement. Recompute processed audio as needed with visible progress; do not present incomplete processing as a finished mix.
- [ ] Match playback/export after restoration to the saved arrangement, preserving clip positions, source ranges, group relationships and stem controls. Handle changed source analysis, unavailable processing and failure/retry without silently replacing the user's decisions.
- [ ] Switching or closing during recomputation and unsaved edits preserves the last valid workspace and warns as needed. Tests cover restart, retry, switching and recomputation failures using real integration seams.

## H — Recover missing or replaced audio in workspaces

**Blocked by:** E and existing #23 (shared library missing-file and relinking capability).

**What to build:** Open an arrangement even when library audio is missing, identify what is wrong and repair the shared stem reference.

**Acceptance criteria:**

- [ ] Keep affected clips, timing and identifying details visible when a referenced stem is missing; allow unaffected tracks to remain usable. Relinking repairs the shared library entry for all workspaces.
- [ ] Before accepting non-identical replacement audio, show useful identity, duration and downstream-workspace impact details and require confirmation. Clips beyond a shorter replacement stay visible and marked unavailable; no silent truncation or deletion.
- [ ] Recover cleanly from canceled/failed relinking, inaccessible files and restart; test shared references, shorter replacement, failure recovery and preservation of unrelated audio/workspaces.
- [ ] Coordinate with #24: changing libraries must not silently destroy an arrangement or invalidate its references. Resolve the earlier clear-timeline behavior against #27's workspace safety requirements when #24 is implemented.

## I — Production workflow and release validation

**Blocked by:** C, D, G, H.

**What to build:** Validate the complete three-song mashup workflow and its usability and packaging on supported targets.

**Acceptance criteria:**

- [ ] With representative real songs, arrange a vocal passage over drums and guitar from two other songs; split/duplicate, zoom/snap, match, save/reopen, recover audio and export. Compare playback and export by listening and record limitations and results.
- [ ] Verify accessible, responsive timeline interactions and error recovery in the development app and packaged desktop builds; cover clean install, writable workspaces, restart, offline use and native dialogs on each supported target where hardware is available. Report unvalidated targets rather than claiming a pass.
- [ ] Run full automated checks, meaningful regression and audio tests, document operations and user-facing limitations, and address release-blocking defects. Account for processing/memory usage, long songs and safety of user files.

## Dependency map

- Start A.
- A → B.
- B → C, D, E and F (these can proceed independently where implementation ownership permits).
- E + F → G.
- E + #23 → H.
- C + D + G + H → I.
- #24 must be reconciled with workspace persistence, but is not a prerequisite for editing or saving workspaces.
