---
"@howaboua/pi-agent-comms": minor
---

**BREAKING**

- Notes and Board are now on if you never set them. The agent keeps notes, and `/compact` starts a fresh window from them instead of writing a summary. Turn either off in `/notes` or `/board`.
- With Notes on, the agent also starts fresh when a task is done and after two hours without you, and shares notes with its subagents. Each has its own switch in `/notes`.

**FEATURES**

- `/notes recommended` shows what differs from the recommended Notes and Board settings and applies it if you agree.
- In a Board swarm, participants can wake an idle teammate by naming them in a reply to the task thread. Subscriptions alone never start a turn.
- The reminder to save notes repeats, for example at 128k, 256k and 384k tokens, instead of appearing once.
- Other extensions can switch the models behind your roles without touching `model-roles.json`. `/roles` shows the active mode.
- Agent Comms is now part of `@howaboua/pi-extensions` and `@howaboua/pi-stuff`. If you also installed it on its own, only one copy runs.

**FIXES**

- After a rollover, later instruction changes stay in the conversation instead of rewriting the opening prompt.
- Agents share findings in the thread they belong to and keep direct messages for assignments and urgent things.
- Sharing and history errors say what to do next.
