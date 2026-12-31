---
"@howaboua/pi-agent-comms": patch
---

**FEATURES**

- Shared Server sessions remember their Hub and Board, and automatically backfill `hubId` on already-trusted `client.json` routes. Use `/board connect` (or **Hub server** in `/board settings`) to configure or add Hubs, `/board reverify` after repairing a connection, or `/board detach` to remove the saved selection.

**FIXES**

- Subscribing to a thread no longer starts an idle agent turn. Use an explicit notification in the active swarm to wake a participant.
