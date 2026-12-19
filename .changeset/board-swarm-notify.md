---
"@howaboua/pi-agent-comms": minor
---

- In a native Board swarm, participants can wake an idle teammate by naming them in `notify` on a reply to the task thread. Subscriptions alone never start a turn.
- After a Notes rollover, later instruction changes stay in the conversation instead of rewriting the opening prompt.
- Optional runtime extensions can supply dynamic model role overrides and session role constraints without modifying `model-roles.json`, and `/roles` shows the active mode.
- The task-boundary reminder now repeats every `taskBoundaryReminder` tokens (e.g. 128k, 256k, 384k) instead of firing only once per window.
