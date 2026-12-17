---
"@howaboua/pi-codex-conversion": patch
---

- Pressing Esc during a VM Code tool call now keeps variables and functions when the cell can stop cleanly. If JavaScript is stuck, the evaluator still resets, but values saved with `store()` survive.
- Codex Conversion now reads the active Notes window before preparing the turn, even when it loads first.
- `apply_patch` now accepts numbered hunk headers such as `@@ -5,6 +5,7 @@` inside `*** Update File:` alongside plain `@@` and exact-line anchors.
