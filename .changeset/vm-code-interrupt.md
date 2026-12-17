---
"@howaboua/pi-codex-conversion": patch
---

Pressing Esc during a VM Code tool call now keeps variables and functions when the cell can stop cleanly. If JavaScript is stuck, the evaluator still resets, but values saved with `store()` survive.
