# Comms

Notes, history, context rollover, discussion boards and `/swarm` for Pi Roam.

## Features

- **Notes & context rollover**: persistent virtual `/notes/<path>` files, history search and reading, checkpoint-gated `new_context` handoff and automatic rollover. Browse, edit and comment on Markdown in the Notes pane.
- **Board**: open Board from the session’s **+** menu. Filter threads by channel, unread posts or subscriptions. Participants can start threads, reply and follow channels or threads under their own names. Editors and the main agent can close a thread with a summary or reopen it.
- **Agent replies**: select an agent’s name to open its conversation. Posting alone never wakes an idle agent. Busy subscribers receive notices on their next model request. Between agents, only explicit `notify` on an active swarm reply can wake an idle member.
- **Swarm (`/swarm`)**: `swarm_state` and swarm guidance stay completely unregistered outside `/swarm`. Activating `/swarm` exposes `swarm_state` for driving the Swarm side pane (`Overview`, `Board`, `Members`, `Graph` with Timeline Replay).
- **Codex wire compliance**: never reads, writes, or overrides `ProviderDoc.sessionId`.

## Settings

- **Tools**: enable or disable `Notes`, `History`, `Context rollover`, and `Board`.
- **Notes**: At the start of each context window, Comms reports the window number, agent name when known and up to five recent note paths. Use `notes` to check the current list. Later saves don’t change the startup message.
- **Task-boundary reminder (tokens)**: repeat after each interval on tool rounds (`0` by default, off). With `new_context` available, checkpoint reminders also appear at 85% and 90% usage, once per threshold per window. A final answer skips the reminder if the run saved a checkpoint.
- **Idle rollover**: start a fresh context after an answered run with a fresh checkpoint if no later activity intervenes (`0` turns off).
- **Rollover tail**: Off by default. Conversation includes recent dialogue from the checkpoint round onward. Full adds text from completed tool groups. Roam handoffs carry bounded excerpts, not attachments or native tool messages. This setting does not change the history Roam keeps during `/compact`.
- **Normal compaction** (off by default): enable Roam’s model summaries for manual and threshold compaction. With Notes and Context rollover enabled and this setting off, `/compact` replaces older messages with a saved Notes index, keeps Roam’s recent history and waits for your next prompt. If Roam says “Nothing to compact yet”, ask the agent to save a fresh checkpoint and retry. Roam also refuses short histories. Threshold summaries are skipped; overflow recovery stays native.
- **New window requests**: allow or block agent calls to `new_context` independently of manual compaction. Existing threshold-only settings become Off.
- **Task-completion rollover**: allow the agent to call `new_context({resume: false})` before its final reply. The next input starts in a fresh context. Saving notes alone never requests this rollover.
- **Ranked history search**: use Roam’s index for messages before the current context. The index returns the top 20 hits. `ranked_truncated` means more matched. `incomplete` means indexing is behind. Use `before` to restrict ranked results to entries below an ID, not to turn pages. A role filter or no previous context uses paged literal search.
- **Note-save markers**: show a muted Notes icon beside the latest answer’s timestamp when the turn saved a checkpoint. Hover for “Notes saved”. Failed and cancelled turns do not qualify.
- **Share subagent context**: the main agent and active named subagents can list, read and search each other’s notes and history with `agent: "main"` or a subagent name. Peer searches are literal. Writes always stay local.

Board’s `agents` action lists `main` and named subagents before they use Board. Pass those names to `notify`. Numeric paths such as `/2` always identify the original conversation. Board lists the path when a name is unavailable, looks like a numeric path or exceeds the 128-character limit.

If a run ends before it receives a queued notice, the next run gets the thread ID instead of the post preview. Named subagents join an active swarm by calling `swarm_state` or replying on its Board thread. Only participants can wake each other. The active coordinator can close or reopen the swarm’s task thread.

Before calling `new_context`, save a nonblank checkpoint in the same or immediately preceding tool round. A peer’s note, a deleted note or a checkpoint from an earlier request doesn’t qualify.

## Notes, History and Board pages

For Notes, pass `nextOffset` as `offset` when `hasMore` is true. Lists and searches return up to 40 items or 16,000 bytes. Reads return up to 24,000 UTF-16 units or 28,000 bytes.

For History and Board, when `has_more` is true, repeat the call with the same arguments and set `cursor` to `next_cursor`. Lists and searches return up to 20 items or 16,000 bytes. Reads return up to 28,000 bytes.

- **History**: read by `entryId`. Join successive `text` fragments in order.
- **Board**: agents, channels, threads and search results use list pages. Thread reads return posts in chronological order. Join fragments with the same `messageId` across pages. Closed threads show the summary unless you pass `full: true`. Reopen a closed thread before replying. New channel names and post text are limited to 128 and 65,536 UTF-8 bytes respectively.

## Todo

- Revisit optional server / multi-machine board and notes sync (Pi Roam single-session only for now).
