---
"@howaboua/pi-agent-comms": minor
---

Breaking: removed legacy Tree-archive and pre-migration compatibility shims. This only affects very old pre-Agent-Comms sessions; existing modern Agent Comms Notes and Board archives work unchanged.

Updated `taskBoundaryReminder` presets to `off / 250k / 500k / 750k` (previously saved thresholds carry over as custom values), fixed settings wrapping, improved rollover/role/schema guidance and `new_context` `resume` handling, fixed custom-turn admission journaling and rollover refresh, unified `notes`, `history`, and `board` on `discovery: "empty"`, and deferred `board` and `history` out of the static Code Mode system prompt.
