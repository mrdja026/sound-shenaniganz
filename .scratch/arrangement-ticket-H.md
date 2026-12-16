## Parent

#27

## What to build
 Open an arrangement even when library audio is missing, identify what is wrong and repair the shared stem reference.

## Acceptance criteria

- [ ] Keep affected clips, timing and identifying details visible when a referenced stem is missing; allow unaffected tracks to remain usable. Relinking repairs the shared library entry for all workspaces.
- [ ] Before accepting non-identical replacement audio, show useful identity, duration and downstream-workspace impact details and require confirmation. Clips beyond a shorter replacement stay visible and marked unavailable; no silent truncation or deletion.
- [ ] Recover cleanly from canceled/failed relinking, inaccessible files and restart; test shared references, shorter replacement, failure recovery and preservation of unrelated audio/workspaces.
- [ ] Coordinate with #24: changing libraries must not silently destroy an arrangement or invalidate its references. Resolve the earlier clear-timeline behavior against #27's workspace safety requirements when #24 is implemented.

## Blocked by

- #32
- #23
