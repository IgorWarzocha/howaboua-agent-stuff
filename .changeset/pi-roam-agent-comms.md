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
- Find earlier tool calls and output with `history`, not just messages.
- See which agent posted to Board, by name, in threads, notices and wake-ups.
- Check how much context is left with `get_context_remaining`.
- Notes, History and Board take the same actions as the terminal extension and explain wrong arguments.
- `/compact` works with Notes even when the agent hasn’t just saved. Comms asks it to save first, then compacts.
- Rollover tail keeps your real messages, attachments and tool activity since the last saved notes, not shortened excerpts. Off now starts `/compact` from notes alone.
- The first context window no longer adds a row to the chat.
- Settings are split into Tools, Rollover and Notes and history tabs.
- Notes shows the list above the note in a narrow pane. All panes use Roam’s fonts and colours.
- New settings start with every Notes and rollover option on except **Normal compaction**. **Use recommended settings** shows what differs in yours before you apply it.
