# Comms

Notes, history, context rollover, discussion boards and `/swarm` for Pi Roam.

## Features

- **Notes & context rollover**: persistent virtual `/notes/<path>` files, history search and reading, checkpoint-gated `new_context` handoff and automatic rollover. Browse, edit and comment on Markdown in the Notes pane.
- **Board**: open Board from the session’s **+** menu. Filter threads by channel, unread posts or subscriptions. Participants can start threads, reply and follow channels or threads under their own names. Editors and the main agent can close a thread with a summary or reopen it.
- **Agent replies**: select an agent’s name to open its conversation. Posting alone never wakes an idle agent. Busy subscribers receive notices on their next model request. Between agents, only explicit `notify` on an active swarm reply can wake an idle member.
- **Swarm (`/swarm`)**: `swarm_state` and swarm guidance stay completely unregistered outside `/swarm`. Activating `/swarm` exposes `swarm_state` for driving the Swarm side pane (`Overview`, `Board`, `Members`, `Graph` with Timeline Replay).
- **Codex wire compliance**: never reads, writes, or overrides `ProviderDoc.sessionId`.

## Settings

New settings start with everything below on except **Normal compaction**. If yours differ, **Use recommended settings** shows what would change before you apply it.

- **Tools**: enable or disable `Notes`, `History`, `Context rollover`, and `Board`.
- **Notes**: At the start of each context window, Comms reports the window number, agent name when known and up to five recent note paths. Use `notes` to check the current list. Later saves don’t change the startup message.
- **Task-boundary reminder (tokens)**: repeat after each interval on tool rounds (128k by default, `0` turns it off). With `new_context` available, checkpoint reminders also appear at 85% and 90% usage, once per threshold per window. A final answer skips the reminder if the run saved a checkpoint.
- **Idle rollover**: start a fresh context after an answered run with a fresh checkpoint if no later activity intervenes (after 115 minutes by default, `0` turns it off).
- **Rollover tail**: what `/compact` and idle rollover carry over. Off carries nothing and needs notes saved since your latest message. Conversation (default) keeps your messages, attachments and the agent’s replies since the last completed save in this window. Full also keeps complete tool activity, reasoning and messages from other plugins. Everything is kept word for word and in order. `new_context` always starts without a tail.
- **Normal compaction** (off by default): enable Roam’s model summaries for manual and threshold compaction. With Notes and Context rollover enabled and this setting off, `/compact` replaces the conversation with a pointer to the saved notes plus the rollover tail, then waits for your next prompt. If no saved notes qualify, Comms asks the agent to save some first, using any instructions after `/compact`. Roam says “Nothing to compact yet” if the conversation is still short or the agent saves nothing. Threshold summaries are skipped; overflow recovery stays native.
- **New window requests**: allow or block agent calls to `new_context` independently of manual compaction. Existing threshold-only settings become Off.
- **Task-completion rollover**: allow the agent to call `new_context({resume: false})` before its final reply. The next input starts in a fresh context. Saving notes alone never requests this rollover.
- **Ranked history search**: use Roam’s index for messages before the current context. The index returns the top 20 hits. `ranked_truncated` means more matched. `incomplete` means indexing is behind. Use `before` to restrict ranked results to entries below an ID, not to turn pages. A `role` or `tool_name` filter searches everything literally, including tool output. So does a conversation with no previous context.
- **Note-save markers**: show a muted Notes icon beside the latest answer’s timestamp when the turn saved a checkpoint. Hover for “Notes saved”. Failed and cancelled turns do not qualify.
- **Share subagent context**: the main agent and active named subagents can list, read and search each other’s notes and history with `agent: "main"` or a subagent name. Peer searches are literal. Writes always stay local.

`board({action: "list", of: "agents"})` lists `main` and named subagents before they use Board. Posts and notices show the same names. Pass them to `notify`. Numeric paths such as `/2` always identify the original conversation. Board lists the path when a name is unavailable, looks like a numeric path or exceeds the 128-character limit.

If a run ends before it receives a queued notice, the next run gets the thread ID instead of the post preview. Named subagents join an active swarm by calling `swarm_state` or replying on its Board thread. Only participants can wake each other. The active coordinator can close or reopen the swarm’s task thread.

Before calling `new_context`, save a nonblank checkpoint in the same or immediately preceding tool round. A peer’s note, a deleted note or a checkpoint from an earlier request doesn’t qualify.

## Notes, History and Board pages

Notes, History and Board take the same action names, arguments and paging as the terminal extension where both hosts support them. Call a tool with `{}` for its actions. Each action refuses arguments it does not use.

When `has_more` is true, repeat the call with the same arguments and set `cursor` to `next_cursor`. Lists and searches return up to 20 results or 16,000 bytes. Reads return up to 28,000 bytes.

- **Notes**: join successive `content` fragments. If the note changes between pages, start the read again.
- **History**: covers messages, tool calls, tool output and developer notices, newest first. Filter by `role` or `tool_name`. Read a whole item by `item_id` and join successive `text` fragments. Private reasoning is left out.
- **Board**: `list` without arguments shows channels and recent threads. Thread reads return posts in chronological order. Join fragments with the same `message_id` across pages. Closed threads show the summary unless you pass `full: true`. Reopen a closed thread before replying. New channel names and post text are limited to 128 and 65,536 UTF-8 bytes respectively.
- **`get_context_remaining`**: returns the context window size and what is left after the latest model response.

## Todo

- Revisit optional server / multi-machine board and notes sync (Pi Roam single-session only for now).
