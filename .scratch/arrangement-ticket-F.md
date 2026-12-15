## Parent

#27

## What to build
 Match and align arranged source passages without changing their intended source content or unexpectedly moving clips. Verify the local #22 whole-song analysis implementation is available on the working branch; its administrative closure is not a blocker.

## Acceptance criteria

- [ ] Preserve source passage identity and each clip's timeline start when tempo changes; update durations correctly and refuse atomically with a clear explanation if a same-stem overlap would result. Revert restores the prior result.
- [ ] Existing whole-song analysis, reference tempo, key scopes, drum pitch exemption and shared stem controls work with clips; grouping and separately positioned passages remain coherent.
- [ ] Show proposed beat-alignment movement and apply only after confirmation, preserving relative positions and refusing impossible nonnegative placement safely.
- [ ] Audible playback and WAV export use the same processed clip ranges, fades and timing; cover transformed audio, source-boundary mapping, errors, cancellation and conflicts. Cross-feature undo integration is verified in the final validation ticket.

## Blocked by

- #29
