# Manage missing, removed and deleted library stems

## Parent

#18

## What to build

Keep the library useful when files change outside the app and let listeners remove entries or deliberately delete their library files.

## Acceptance criteria

- [ ] Missing stems remain visible with warnings and can be relinked; reconciliation preserves edits and never silently erases audio or metadata.
- [ ] Remove a song or individual stem without deleting files, persist exclusions across scans and restarts, and allow explicit reimport.
- [ ] A separate confirmed delete action targets only selected library content and does not affect unrelated files; partial or failed operations are reported.
- [ ] Tests cover missing files, relinking, exclusions, reimport, confirmed deletion, path boundaries and failures.

## Blocked by

- #19
