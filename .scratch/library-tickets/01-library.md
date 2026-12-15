# Browse and add songs from a persistent library

## Parent

#18

## What to build

On opening the app, discover existing recognizable stems grouped in song folders in the default library. Browse and search the songs, expand one, and add all or selected stems to a fresh timeline. Preserve the collection between launches in both development and desktop environments.

## Acceptance criteria

- [ ] Development uses the project-root library; the packaged app uses a writable default under the user's Documents. One folder represents each source song.
- [ ] Startup scans recognizable stem names and displays grouped songs; search, expansion, Add all and selected-stem addition work end to end.
- [ ] A versioned JSON index stores stable song and stem identities and portable references; names or matching titles do not merge entries. Writes are safe against interruption and invalid indexes are reported without deleting audio.
- [ ] Adding more stems of an already loaded song skips stems already on the timeline, while distinct recordings remain distinct; playback and export work and existing timeline add/reset behavior is respected.
- [ ] The library remains available across restarts; the timeline starts empty. The library works through a constrained local service in development and Electron without giving the renderer arbitrary file access.
- [ ] Meaningful application and service tests cover discovery, selection, persistence, duplicate prevention, errors and playback; an Electron smoke check verifies writable storage.

## Blocked by

None — can start immediately.
