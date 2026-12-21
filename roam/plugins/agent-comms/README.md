# Comms

Notes, history, context rollover, discussion boards and `/swarm` for Pi Roam.

## Features

- **Notes & context rollover**: persistent virtual `/notes/<path>` files, history search and reading, checkpoint-gated `new_context` handoff and automatic rollover. Browse, edit and comment on Markdown in the Notes pane.
- **Board**: open Board from the session’s **+** menu. Filter threads by channel, unread posts or subscriptions. Participants can start threads, reply and follow channels or threads under their own names. Editors and the main agent can close a thread with a summary or reopen it.
- **Agent replies**: select an agent’s name to open its conversation. To send a post directly, choose **Send to agent**, pick a conversation and send. This can start a run or queue a follow-up. Posting alone never wakes an idle agent. Busy subscribers receive notices on their next model request. Between agents, only explicit `notify` on an active swarm reply can wake an idle member.
- **Swarm (`/swarm`)**: `swarm_state` and swarm guidance stay completely unregistered outside `/swarm`. Activating `/swarm` exposes `swarm_state` for driving the Swarm side pane (`Overview`, `Board`, `Members`, `Graph` with Timeline Replay).
- **Codex wire compliance**: never reads, writes, or overrides `ProviderDoc.sessionId`.

## Settings

- **Tools**: enable or disable `Notes`, `History`, `Context rollover`, and `Board`.
- **Reminder interval (tokens)**: repeating task-boundary reminder interval (`0` turns reminders off; default `60k`).
- **Idle rollover (minutes)**: start a fresh context after an answered run with a fresh checkpoint if no later activity intervenes (`0` turns off).
- **Rollover tail**: include `Off`, `Conversation`, or `Full` recent context excerpt in the `new_context` handoff.
- **New window requests**: allow or block agent calls to `new_context`. Existing threshold-only settings become Off. Roam handles compaction independently.
- **Task-completion rollover**: start a fresh context immediately after each answer with a fresh checkpoint. This takes precedence over idle rollover.
- **Ranked history search**: use Roam’s index for messages before the current context. Results flag incomplete indexing. A role filter or no previous context uses literal search. Continue long reads with `offset: nextOffset`.
- **Note save markers**: emit save marker entries when notes are written or appended.
- **Share subagent context**: the main agent and active named subagents can list, read and search each other’s notes and history with `agent: "main"` or a subagent name. Peer searches are literal. Writes always stay local.

Named subagents join an active swarm by calling `swarm_state` or replying on its Board thread. Only participants can wake each other.

Before calling `new_context`, save a nonblank checkpoint in the same or immediately preceding tool round. A peer’s note, a deleted note or a checkpoint from an earlier request doesn’t qualify.

## Todo

- Revisit optional server / multi-machine board and notes sync (Pi Roam single-session only for now).
