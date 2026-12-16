## Parent

#27

## What to build
 Reopen a saved matched arrangement with the same source passages and predictable processing status.

## Acceptance criteria

- [ ] Save reference-song, tempo/key/beat decisions, corrections and clip data needed to restore the arrangement. Recompute processed audio as needed with visible progress; do not present incomplete processing as a finished mix.
- [ ] Match playback/export after restoration to the saved arrangement, preserving clip positions, source ranges, group relationships and stem controls. Handle changed source analysis, unavailable processing and failure/retry without silently replacing the user's decisions.
- [ ] Switching or closing during recomputation and unsaved edits preserves the last valid workspace and warns as needed. Tests cover restart, retry, switching and recomputation failures using real integration seams.

## Blocked by

- #32
- #33
