# Save newly separated songs directly to the library

## Parent

#18

## What to build

Choose a source song and separate it into the active library without choosing an output folder or automatically adding stems to the timeline.

## Acceptance criteria

- [ ] Remove the per-separation output-folder picker; generated stems are saved in a new source-song folder in the active library and become browsable.
- [ ] The timeline is unchanged during and after separation; progress, failures and incomplete but usable output are visible.
- [ ] Extract title and artist from source audio tags where available, fall back to filename, record duration and persist editable title and artist.
- [ ] Warn about likely duplicate audio, distinguishing evidence of identical content from matching names, and allow keeping both without overwriting either entry.
- [ ] Tests cover normal separation, partial failure, metadata, duplicate choices, persistence and no automatic timeline addition using the existing processing seam.

## Blocked by

- #19
