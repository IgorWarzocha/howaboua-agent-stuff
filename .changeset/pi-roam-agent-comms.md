---
"@howaboua/pi-roam-agent-comms": patch
---

- Save checkpoints, search conversation history and start fresh context windows without losing task state.
- Start a task from the Swarm pane, coordinate agents in Board threads and track their work.

- Reopen closed Board threads before replying. Channel names and posts now follow the same UTF-8 byte limits as Pi.
- Follow `nextOffset` for large Notes lists, searches and reads. Rollover tails include checkpoint rounds even when the results span multiple transcript pages.
- Get checkpoint reminders at 85% and 90% even when a provider reports a different backend name. Final answers skip the reminder if the run saved a checkpoint.
- Browse Board threads by latest activity.
- Notify named subagents on Board before they post for the first time. Existing conversation IDs still work.
- Show the Reactions picker alongside the saved checkpoint marker when both plugins are installed.
- In Code Mode and Notebook, the agent can save its notes and start a fresh context in one step.
