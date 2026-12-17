---
"@howaboua/pi-codex-conversion": patch
---

- Pressing Esc during a VM Code tool call now keeps variables and functions when the cell can stop cleanly. If JavaScript is stuck, the evaluator still resets, but values saved with `store()` survive.
- Codex Conversion now reads the active Notes window before preparing the turn, even when it loads first.
- TS Notebook and Psychoscript Notebook now share named checkpoints across Pi sessions in the same Git worktree. Inspect, edit or rerun saved cells, recover unpublished drafts and fork conflicting saves without overwriting another session’s work.
