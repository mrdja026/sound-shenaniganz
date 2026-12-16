# Handoff: Sound Shenaniganz

Snapshot: 2026-12-15. This is a handoff for a fresh session in this same repository. Recheck live Git and GitHub state before acting; this document is not a substitute for the issues or source code.

## Later update: #23 branch and deferred review

- The user has moved the unfinished #23 work to branch `feat/BigUpdate`, commit `dcc5398` (`Big big update - SLOP`), and explicitly said that this work and its outstanding review findings will be reviewed later. Do not resume that review or assume #23 is complete unless the user asks. The branch had a clean working tree when checked, before this scratchpad update.
- The commit includes the #23 implementation changes, `CONTEXT.md`, the `.scratch/` drafts and this scratchpad. The older statements below that those files are uncommitted describe the earlier snapshot and no longer apply to this branch.
- The #23 review found a deletion race: another process can replace a file between the final hash check and deletion. Older missing entries without a saved audio hash also cannot be safely relinked by the current implementation; different or shorter replacements require workspace recovery handling. Preserve these findings for the later review and do not present #23 as finished.
- Automated verification before the final small scanner fix: full suite **78 passed, 1 opt-in GPU test skipped**, and production build passed. After that fix, typechecking and **24 targeted library tests** passed; the full suite was not rerun. Manual UI and listening verification were not performed.
- At the last check, local `main` remained at `86bbb37`, three commits ahead of `origin/main`; `feat/BigUpdate` was one commit ahead of local `main`. Recheck Git and the tracker rather than relying on this snapshot.

## Goal and user preferences

The user wants a simple, clean mashup application: take a vocal passage from one song, drums from another and guitar from a third, arrange them independently, match them musically and export the result. Avoid turning the app into a full DAW. The user explicitly declined a prototype and wants production implementation, with a full sweep/review later. Avoid repeated confirmations for already authorized work; continue until the requested work is done, and report honestly if a real blocker prevents it. Do not use Docker.

Target development machine: Windows, NVIDIA RTX 4080 Super (16 GB VRAM), 64 GB RAM, 14th-generation Intel CPU. Apple Silicon is also a packaging target. Use host tools directly. Project instructions and domain terms are in `AGENTS.md`, `CONTEXT.md` and `docs/agents/`.

## Current repository state

- Branch `main` is **three commits ahead of `origin/main`** at this snapshot. None of these three commits has been pushed in this session:
  - `c517098` — library-wide BPM/key/beat analysis (#22).
  - `b0d1c6d` — timeline clip arrangement (#28 and #29).
  - `86bbb37` — saved workspaces (#32).
- `CONTEXT.md` has **uncommitted** user-session glossary updates defining clip and workspace and updating shared playhead. Preserve them; do not discard or silently include them in an unrelated commit.
- `.scratch/` contains untracked arrangement drafts, ticket bodies, an issue-ID mapping and the publishing helper. Preserve them unless the user asks otherwise. The published source of truth is GitHub spec #27 and its sub-issues. `WhatWeDid.md` contains useful historical context, but its branch/packaging/issue-status details can be stale.
- Do not assume an installer was rebuilt. An unpacked Windows Electron package was rebuilt and exercised; it is not a clean installer/uninstaller test. The previous Apple Silicon DMG is historical and does not contain these latest changes. Apple GPU processing, signing/notarization, and clean distribution remain separate validation concerns.

## Implemented in this session

- **#22**: songs are analyzed in the library before timeline selection; BPM/key corrections persist, analysis is refreshed after stem changes, and selected stems carry whole-song analysis into matching. Unidentified stems are treated as pitched audio with a warning. Automated tests passed at the time; the user has not reported a fresh end-to-end UX assessment for this feature.
- **#28 and #29**: stems can be trimmed and moved as timeline passages; clips can be split, duplicated and removed, with same-stem overlap prevented, source WAVs preserved, short fades and corresponding playback/export behavior. Numeric editing and drag handles exist. Matching is deliberately unavailable while edited clips exist; active matching must be reverted before editing. #33 is intended to integrate these workflows.
- **#32**: versioned local workspace data is stored under the active library's `.workspaces` directory. Multiple workspaces, 10-second autosave, explicit Save/Save as, opening/switching and last-workspace restoration are implemented. Saving uses atomic replacement, revision checks and `proper-lockfile` to coordinate processes. Electron attempts a close-time save and warns if it cannot save. Directly added WAVs can be copied to the library while retaining their clip edits. If an active workspace cannot load audio, the user can retry or open another workspace. Interactive relinking is deferred to #35/#23. Saving with active tempo/key matches is blocked until #34 handles restoration.
- #32 was reviewed using the Matt Pocock implementation/review flow. Review found and prompted fixes for multiple save/switch, restoration, locking, file-import and close-time races. This is not the user's planned final full-sweep review.

## Verification snapshot

- Latest full suite for #32: `npm test -- --workers=1` — **69 passed, 1 opt-in GPU test skipped**. Typechecking and production build passed.
- `npm run desktop:package` rebuilt the unpacked Windows package. `npm run desktop:test-packaged` passed with CPU separation, analysis/transform, and an edited workspace saved on close and reopened. This did not test a clean installer/uninstaller, user listening quality, or a new Apple Silicon package.
- Earlier test runs found and fixed existing hard-coded 44.1 kHz assertions, shared temporary-library interference under parallel workers, and several actual races. Prefer one worker unless test isolation is improved.
- A dependency install reported 12 full npm audit advisories (11 moderate, 1 high); these were historical build-tool advisories as reported by npm, not a fresh security assessment. Recheck rather than asserting their present severity or scope.

## Issues and dependencies

GitHub spec: [#27: clip arrangement and saved workspaces](https://github.com/mrdja026/sound-shenaniganz/issues/27). The user approved its nine-ticket breakdown and explicitly rejected prototyping. Actual open/closed states and native blockers should be refreshed with `gh` before implementation.

At this snapshot, #22, #28, #29 and #32 are **still open** despite local commits. GitHub consequently still reports #29 blocked by #28, and #30–#33 blocked by #29. Do not equate an open issue with absent local code or silently close issues during the planned later sweep. The user explicitly wants a full review/sweep later. GitHub operations were previously authorized, but sandbox and approval rules still apply.

- [#30](https://github.com/mrdja026/sound-shenaniganz/issues/30) — zoom, snap and clean timeline editing.
- [#31](https://github.com/mrdja026/sound-shenaniganz/issues/31) — undo/redo arrangement edits.
- [#33](https://github.com/mrdja026/sound-shenaniganz/issues/33) — tempo, key and beat matching with arranged clips; currently #29 is a GitHub blocker. This is central to the user's mashup goal.
- [#34](https://github.com/mrdja026/sound-shenaniganz/issues/34) — restore matching in saved workspaces; blocked by #32 and #33. Until then, the app refuses to save applied/processing matches rather than silently restoring original audio.
- [#23](https://github.com/mrdja026/sound-shenaniganz/issues/23) — missing, removed, deleted and relinked library stems; #19 is closed, so this is independently actionable.
- [#35](https://github.com/mrdja026/sound-shenaniganz/issues/35) — workspace missing/replaced audio recovery; blocked by #32 and #23.
- [#24](https://github.com/mrdja026/sound-shenaniganz/issues/24) — switch library sources. Its earlier clear-timeline behavior must be reconciled with #27's saved-workspace safety; it is not a prerequisite for ordinary workspace use.
- [#36](https://github.com/mrdja026/sound-shenaniganz/issues/36) — end-to-end production validation; blocked by #30, #31, #34 and #35. Includes representative real-song listening and playback/export comparison.

## Suggested next steps and skills

1. Run `git status -sb`, inspect relevant diffs and `git log`, and refresh GitHub issue states/blockers. Preserve existing uncommitted files. Remember `main` contains unpushed work.
2. The user wanted the complete review/sweep later. If they ask for it now, use the Matt Pocock **code-review** flow against an explicitly chosen fixed point and the applicable specs; report and resolve real findings, and distinguish automated checks from listening/UX verification. Do not close issues or push simply because code exists without considering the user's review plan.
3. If the user instead selects a next implementation ticket, use Matt Pocock **implement**, with **tdd** at the seams already agreed for #27: the app workflow and the audio playback/export boundary. Follow the ticket's real dependencies, use targeted checks and the full suite, review, and commit the finished change. The current open blocker records may need the user's planned verification/sweep; do not silently bypass an actually unimplemented dependency.
4. #33 and #34 together are important for making saved clip mashups practical; #30/#31 improve usability and safety, and #23/#35 handle missing audio. Select a ticket based on the user's current request or existing priority; do not assume they requested all of them.
5. For the context boundary itself, **ask-matt** says that in the same harness and directory `/compact` is generally preferable when relevant context must be retained; `/handoff` is mainly for portability to another harness, directory or person. The user explicitly requested this local scratchpad and a pasteable prompt, so those are supplied regardless. Fresh ticket implementations can use a fresh context once the issue and relevant code are read.

## Suggested prompt for the next session

```text
Work in C:\Users\Mrdjan\Documents\workspace\songs-shenaniganz. Read AGENTS.md and scrachpad.md, then verify git status, recent commits, and live GitHub issue states before acting. Preserve the uncommitted CONTEXT.md and .scratch files; local main contains unpushed commits. The goal is a clean, simple mashup app combining vocal, drums, and guitar passages from different songs, not a full DAW. The user declined prototyping and wants a full sweep review later.

Use the relevant Matt Pocock skill for the task I give you. For a ticket, read the published issue and spec #27, respect real blockers, use the agreed app-workflow and audio playback/export test seams, run appropriate tests, perform the skill's review, and commit finished work. Do not stop at a partial implementation or repeatedly ask for permission already granted; explain a genuine blocker and any remaining limitations honestly. Do not close issues, push, or discard local changes merely because a handoff says work was implemented; check current state and my instructions.

My next task is: [insert the issue number or request here].
```
