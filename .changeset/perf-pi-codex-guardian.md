---
"@howaboua/pi-codex-guardian": patch
---

- Reduced tool-call approval latency by reusing a single isolated argument-matcher process across calls instead of spawning Node on every matching tool call.
