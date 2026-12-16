---
"@howaboua/pi-subdir-agents": patch
---

- Reduced filesystem work on large `grep` and file-discovery results by deduplicating paths and caching shared ancestor walks. Changes to `AGENTS.md` are detected even when file size and modification time stay the same.
