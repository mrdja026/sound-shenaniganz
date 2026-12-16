## Parent

#27

## What to build
 Persist and restore an editable arrangement, automatically and on demand, with explicit failure recovery.

## Acceptance criteria

- [ ] Start in an automatically saved Untitled workspace, autosave changes every 10 seconds, show saving/saved/error state, and offer explicit Save, Save as, create/open/switch. Save as makes and activates an independent copy.
- [ ] Reopen the most recent workspace with source identities, clips, positions, stem levels/mute/solo and relevant UI-independent settings intact; preserve existing audio without duplicating library files. Handle existing direct-file/folder timeline inputs explicitly: persist safe references or offer library import, and never silently discard them.
- [ ] Protect writes against interruption, serialize concurrent saves, and handle invalid/unknown versions and read/write failures without overwriting the only usable copy. Keep unsaved edits open, allow retry, flush pending changes on switch/close where possible, and warn before losing them.
- [ ] Automated tests cover timers, save-as isolation, restart, same-name/collision handling, interrupted and failed saves, and independent local workspace files. Verify a packaged desktop workspace uses a writable user location without arbitrary renderer filesystem access.
- [ ] Choose and document versioned JSON or a bundled database based on actual needs; no automatic library database migration is required. Workspaces are local references, not portable audio packages.

## Blocked by

- #29
