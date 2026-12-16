---
"@howaboua/pi-subdir-agents": patch
---

- Reduced filesystem overhead on large `grep` and file-discovery tool results by deduplicating paths, merging ancestor walks with a short-lived cache, and skipping unchanged `AGENTS.md` hashes.
