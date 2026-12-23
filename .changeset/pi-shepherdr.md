---
"@howaboua/pi-shepherdr": minor
---

**FEATURES**

- `/swarm <task>` has workers coordinate in one Board thread, where they can wake each other by name. It needs Agent Comms with Board on. `/swarm stop` ends it.
- `/swarm` without a task opens the board: read along, filter by member, message a worker or look at its terminal in the Herdr app.
- `/mode` switches the models of the session, the defaults, the profiles and your Agent Comms roles together. Define modes in `~/.pi/agent/shepherdr/modes.json`.
- Agents can read their own terminal and queue one slash command for the end of the turn.
- New installs get fuller `explorer`, `general` and `reviewer` profiles on GPT-6.3 Astra. Profiles you already have stay as they are.

**FIXES**

- Orchestration guidance comes back after a Notes rollover even when Shepherdr loads first.
- Errors say when to ask you for help instead of telling the agent to reload.
