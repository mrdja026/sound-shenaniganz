## Parent

#27

## What to build
 Recover from clip and arrangement editing mistakes within the active session.

## Acceptance criteria

- [ ] Undo/redo move, trim, split, duplicate, delete and applicable group changes atomically, restoring clip identity, source range, placement and stem controls without violating overlap rules.
- [ ] A new edit after undo clears the redo branch; unavailable actions are clear. Session history starts fresh after reopening a workspace and never mutates source audio.
- [ ] Application tests verify playback/export after undo/redo and history boundaries, including deletion of the final clip and restoring its track.

## Blocked by

- #29
