---
"@howaboua/pi-shepherdr": minor
---

- With Agent Comms loaded and native Board enabled, use `/swarm <task>` to coordinate workers in one thread. Explicit notifications can wake idle participants until the thread closes or you run `/swarm stop`.
- Follow a swarm beside Pi with the optional Herdr Swarm pane. See who’s working, read Board replies and open member chats.
- Agents can read their own terminal and queue a slash command for the end of the turn. Aborting cancels the command. Agents cannot quit their own session.
