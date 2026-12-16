---
"@howaboua/pi-agent-comms": patch
---

- Task boundary reminders now work on any context window, with new 64k and 128k presets. They show usage against actual capacity and prompt the agent to save missing or stale checkpoints. Reminders remain off by default.
- Notes and History open and search faster in long sessions, especially after repeated note edits or context rollovers.
- Agent Comms does less work at startup and between turns. The Board viewer skips unchanged updates.
