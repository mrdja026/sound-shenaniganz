## Parent

#27

## What to build
 Add stems as full-length clips, trim either edge and move each clip independently; play, seek and export a mix of clips from different songs. This is the first end-to-end arrangement slice.

## Acceptance criteria

- [ ] Trim start/end non-destructively, restore hidden source audio within bounds, move clip independently with nonnegative timeline position, and see the waveform reflect its source range and placement.
- [ ] Playback, seek, pause/resume and WAV export use identical ranges, offsets, stem volume/mute/solo and short automatic edge fades; test sample timing, gaps, simultaneous clips and fade behavior.
- [ ] Existing whole-song movement remains usable and preserves relative clip placement. Add-all and selected-stem behavior remain intact, including skipping a stem already present.
- [ ] Existing tempo/key matching either respects source ranges and clip placement or is visibly unavailable for edited clips until the matching ticket; never silently lose or misplace audio.
- [ ] Meaningful application/audio tests and a representative desktop smoke check pass; original library files remain unchanged.

## Blocked by

None — can start immediately.
