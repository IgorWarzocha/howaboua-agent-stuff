---
"@howaboua/pi-codex-conversion": patch
---

- Collapsed Code Mode results now fit the terminal width without adding blank rows between lines. Previews show up to five rows of output.
- Code Mode no longer repeats Gemini’s media labels below the corresponding tool results.
- Pressing Esc during a VM Code tool call now keeps variables and functions when the cell can stop cleanly. If JavaScript is stuck, the evaluator still resets, but values saved with `store()` survive.
- Codex Conversion now reads the active Notes window before preparing the turn, even when it loads first.
- `apply_patch` now accepts numbered hunk headers such as `@@ -5,6 +5,7 @@` inside `*** Update File:` alongside plain `@@` and exact-line anchors.
- TS Notebook and Psychoscript Notebook now share named checkpoints across Pi sessions in the same Git worktree. Inspect, edit or rerun saved cells, recover unpublished drafts and fork conflicting saves without overwriting another session’s work.
- Code Mode and Notebook syntax errors now point to the failing character and show the line and column without repeating the error label.
