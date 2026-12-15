# Import and identify existing stems

## Parent

#18

## What to build

Bring existing stems into the library and resolve files discovered by the library scan that cannot be confidently identified.

## Acceptance criteria

- [ ] Import a song folder or selected files, assign them to a source song and stem types, and copy audio into its library folder without changing originals.
- [ ] Recognized names are assigned automatically; ambiguous or unrecognized scanned files are visible for manual identification and never silently guessed.
- [ ] Show useful metadata and partial import failures, retain successfully imported stems, and avoid overwriting existing files.
- [ ] Warn for likely duplicates, distinguish same-name matches from confirmed identical audio, and allow retaining separate versions.
- [ ] Imported and manually identified stems appear in the library and survive restart; tests cover copying, classification, collisions, partial failure and duplicates.

## Blocked by

- #19
