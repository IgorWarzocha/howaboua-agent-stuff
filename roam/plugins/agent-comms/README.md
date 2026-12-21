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
- **Context remaining**: with Notes enabled, `get_context_remaining` reports the model window and tokens and percentage remaining as of the calling assistant message. Unknown usage returns null for both estimates.
- **Task-boundary reminder (tokens)**: repeat after each interval (`0` by default, off). With `new_context` available, tool rounds also trigger checkpoint reminders at 85% and 90% usage unless a fresh checkpoint exists.
- **Idle rollover**: start a fresh context after an answered run with a fresh checkpoint if no later activity intervenes (`0` turns off).
- **Rollover tail**: Off by default. Conversation includes recent dialogue from the checkpoint round onward. Full adds text from completed tool groups. Roam handoffs carry bounded excerpts, not attachments or native tool messages. This setting does not change the history Roam keeps during `/compact`.
- **Normal compaction** (off by default): enable Roam’s model summaries for manual and threshold compaction. With Notes and Context rollover enabled and this setting off, `/compact` replaces older messages with a saved Notes index, keeps Roam’s recent history and waits for your next prompt. If Roam says “Nothing to compact yet”, ask the agent to save a fresh checkpoint and retry. Roam also refuses short histories. Threshold summaries are skipped; overflow recovery stays native.
- **New window requests**: allow or block agent calls to `new_context` independently of manual compaction. Existing threshold-only settings become Off.
- **Task-completion rollover**: allow the agent to call `new_context({resume: false})` before its final reply. The next input starts in a fresh context. Saving notes alone never requests this rollover.
- **Ranked history search**: use Roam’s index for messages before the current context. Results flag incomplete indexing. A role filter or no previous context uses literal search. Continue long reads with `offset: nextOffset`.
- **Note-save markers**: show a muted Notes icon beside the latest answer’s timestamp when the turn saved a checkpoint. Hover for “Notes saved”. Failed and cancelled turns do not qualify.
- **Share subagent context**: the main agent and active named subagents can list, read and search each other’s notes and history with `agent: "main"` or a subagent name. Peer searches are literal. Writes always stay local.

Named subagents join an active swarm by calling `swarm_state` or replying on its Board thread. Only participants can wake each other.

Before calling `new_context`, save a nonblank checkpoint in the same or immediately preceding tool round. A peer’s note, a deleted note or a checkpoint from an earlier request doesn’t qualify.

## Todo

- Revisit optional server / multi-machine board and notes sync (Pi Roam single-session only for now).
