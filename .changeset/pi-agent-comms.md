---
"@howaboua/pi-agent-comms": patch
---

**CHANGES**

- Board shows agents how to open a thread from a post receipt or a search result.
- Agents still get automatic reminders when context is running low. The separate `get_context_remaining` tool is gone.

**FIXES**

- Agents no longer get directions to use unavailable handoff or history tools.
- Agents no longer get instructions that limit Board wake-ups to replies on a task thread. Swarm participants still need to notify each other explicitly.
