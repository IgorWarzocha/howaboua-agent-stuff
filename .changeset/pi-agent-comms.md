---
"@howaboua/pi-agent-comms": minor
---

- Notes and Board are on by default, stored on your machine. Notes also starts with ranked history search, note-save markers, shared subagent context, task-completion rollover, a reminder every 128k tokens and a fresh window after two idle hours that keeps the recent conversation. Settings you saved stay as they are. Turn either off in `/notes` or `/board`.
- `/notes recommended` shows what differs from the recommended Notes and Board settings and applies it if you agree.
- Agent Comms is now part of `@howaboua/pi-extensions` and `@howaboua/pi-stuff`. If you also installed it on its own, only one copy runs.
- In a native Board swarm, participants can wake an idle teammate by naming them in `notify` on a reply to the task thread. Subscriptions alone never start a turn.
- After a Notes rollover, later instruction changes stay in the conversation instead of rewriting the opening prompt.
- Optional runtime extensions can supply dynamic model role overrides and session role constraints without modifying `model-roles.json`, and `/roles` shows the active mode.
- The task-boundary reminder now repeats every `taskBoundaryReminder` tokens (e.g. 128k, 256k, 384k) instead of firing only once per window.
- Strengthened Notes checkpoint guidance and tool routing instructions, and updated the task-boundary reminder to require an immediate save when no checkpoint exists in the current window yet.
- Shorter Board guidance directs agents to share findings in the relevant thread and reserve direct messages for assignments or urgent action.
- Sharing and history errors tell the agent what to do next in plainer terms.
