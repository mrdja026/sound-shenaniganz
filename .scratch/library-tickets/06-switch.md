# Switch library sources and clear the timeline

## Parent

#18

## What to build

Select a different library folder in settings; the app loads that collection and clears the active timeline while leaving the previous library intact.

## Acceptance criteria

- [ ] Choose a library folder in settings and remember the active source across restarts in development and the packaged app.
- [ ] A successful switch loads the new library and clears the timeline without moving or deleting files in either library.
- [ ] A cancelled or failed switch reports any error and preserves the prior usable library and timeline.
- [ ] Tests cover switching between populated libraries, restart, cancellation and failure, plus a packaged desktop check with a temporary writable library.

## Blocked by

- #19
