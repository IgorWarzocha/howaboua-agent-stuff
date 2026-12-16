---
"@howaboua/pi-codex-provider": patch
---

- Added Intelligent prewarming (off by default). Codex can open a WebSocket at session start while you type, without sending a prompt.
- Reduced per-turn latency and CPU overhead during streaming, usage recording, session continuity checks, post-compaction replay, and image hashing.
- The status line now shows time until each usage limit resets in days, hours or minutes.
