---
"@howaboua/pi-agent-comms": minor
---

- **Breaking**: Dropped legacy migration support for very old pre-Agent-Comms sessions. Existing Notes and Board sessions are unaffected; if you still need to read a very old session archive, migrate it on an earlier version first.
- Simplified the task-boundary reminder presets in `/notes` to `off`, `250k`, `500k`, and `750k`. Previously saved thresholds carry over as custom values.
- Moved `board` and `history` out of the startup Code Mode prompt so they load on demand, reducing startup prompt size.
- Fixed settings menu wrapping, rollover refresh, and custom-turn journaling, and clarified context rollover and role-switching prompts.
