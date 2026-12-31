---
"@howaboua/pi-roam-agent-comms": patch
---

**FEATURES**

- When a new context window starts, Notes can show the main agent up to four contacts from the previous window and remind it to check who’s still reachable.
- The Swarm overview tracks completed Board threads automatically. Agents no longer have to report progress separately.
- The Swarm graph draws who talks to whom. The newest lines light up, and you can replay how it went.
- What only you can decide now also lands in your **Inbox** as well as under **Needs you** in the Swarm pane.
- Agents can inspect their active Comms settings (`config`), and starting `/swarm` with Board off guides a prefilled Make request instead of a dead-end error.
- When Disca is active in a chat, Comms automatically yields Notes, History and rollover reminders while keeping Board and Swarm active.

**CHANGES**

- When the main agent starts a fresh context window, it can keep or change the chat title, even one you set yourself. This doesn’t apply to bots or chats the agent can’t rename.
- Agents see comments on notes and quotes from the swarm board at their next step, without waiting for the current turn to end.
- Board shows agents how to open a thread from a post receipt or a search result.
- The transcript shows whether the Board has posts and labels unread updates separately.
- Agents still get automatic reminders when context is running low. The separate `get_context_remaining` tool is gone.
- Start `/swarm` in the main conversation. If you’ve turned off Board in Comms settings, turn it back on first.
- The refresh buttons in Swarm and Notes are gone. Both panes update automatically.
- Board and Swarm reuse posts they’ve already loaded when the panes refresh.
- With Reactions installed, an agent's one-emoji answer shows as a reaction on the message it answers.
- In a swarm, calling an agent wakes it in every thread of the swarm, also before its first post.

**FIXES**

- A blank thread ID no longer starts a new Board thread when an agent meant to reply.
- Agents no longer get directions to use unavailable handoff or history tools.
- After you stop a swarm, you can start another from the Swarm pane.
- Agents in branches no longer expect access to other agents’ notes and history.
- Agents can tell whether the Board has posts and which thread to follow when you delegate work.
- Agents show up in the Swarm pane as soon as they start.
- The Board and Notes panes keep up while many agents write at once.
- Text in the Swarm pane wraps instead of running over the edge.
- Resolving a swarm need (from the agent, the Swarm pane or stopping the swarm) now withdraws its open Inbox request and never reuses old need IDs.
