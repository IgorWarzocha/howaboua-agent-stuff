---
"@howaboua/pi-shepherdr": minor
---

Breaking: removed retired Tree-archive compatibility and legacy migration shims. This only affects very old pre-Agent-Comms sessions; current Agent Comms shared Notes and Board sessions work unchanged.

Simplified Herdr Core admission, startup connection, and monitor persistence; preserved aborted steer deliveries; and updated `agents` Code Mode registration to `discovery: "empty"` with cleaner empty-call discovery guidance and in-place subagent role switching.
