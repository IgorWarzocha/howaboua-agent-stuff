---
"@howaboua/pi-shepherdr": minor
---

- With Agent Comms loaded and native Board enabled, use `/swarm <task>` to coordinate workers in one thread. Explicit notifications can wake idle participants until the thread closes or you run `/swarm stop`.
- Run `/swarm` without a task to browse posts, filter by member, inspect workers, message them directly or peek at their terminals in Herdr App.
- Agents can read their own terminal and queue a slash command for the end of the turn. Aborting cancels the command. Agents cannot quit their own session.
- Native Pi restores orchestration guidance after a Notes rollover even when Shepherdr loads first.
- Define reusable global model modes in `~/.pi/agent/shepherdr/modes.json` and switch across session, defaults, profiles, and optional Agent Comms roles with `/mode` or `/herdr` without modifying base profile or role files.
- Instructions and errors now speak to the agent directly, and say when to ask you for help instead of telling it to reload.
