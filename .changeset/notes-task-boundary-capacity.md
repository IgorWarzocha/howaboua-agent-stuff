---
"@howaboua/pi-agent-comms": patch
---

- Task boundary reminders now work on any context window, with new 64k and 128k presets. They show usage against actual capacity and prompt the agent to save missing or stale checkpoints via notes. Reminders remain off by default.
- Reduced startup, per-turn hook, and board viewer polling overhead by caching settings and branch state, lazy-loading disabled features, and reusing SQLite connections with conditional HTTP polling.
- Sped up History and Notes lookups, full-text and literal searches, large item/note reads, and background history indexing on long sessions with many context rollovers.
