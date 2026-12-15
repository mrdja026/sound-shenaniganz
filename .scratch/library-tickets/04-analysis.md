# Analyze library songs before mixing

## Parent

#18

## What to build

Show BPM and key for library songs before they are added to the timeline, using all available stems and allowing corrections that persist.

## Acceptance criteria

- [ ] Automatically analyze newly discovered, imported or separated songs using all available stems, independently of timeline selection; show progress, confidence, unknown and failure states with retry.
- [ ] Persist detected results, beat information and manual BPM/key corrections; reanalysis or staleness follows changes to stem membership or content without silently overwriting corrections.
- [ ] Adding selected stems carries the relevant whole-song analysis into the existing matching workflow rather than replacing it with a subset-only estimate.
- [ ] Tests cover analysis, restart, corrections, invalidation, failure and retry, and matching when only a vocal is added.

## Blocked by

- #19
