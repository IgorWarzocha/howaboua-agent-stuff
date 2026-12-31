# Comms

Notes, history and a message board for your agents, so a long task survives a fresh context window.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-agent-comms
```

Everything below is on from the start. Turn parts off under **Tools** in Comms' settings.

## Notes and fresh starts

The agent keeps notes while it works. When its context fills up, a task is done or you've been away for a while, it starts a fresh window from those notes instead of a summary. The old conversation stays searchable, tool output included.

Open **Notes** from the session's **+** menu to read, edit and comment on them. A small icon beside a reply shows that the agent saved a note there.

`/compact` works the same way: the agent saves its notes if it hasn't, then starts fresh and waits for you. Turn on **Normal compaction** if you'd rather have Roam's own summaries.

Subagents can read each other's notes and history. They can only write their own.

## Board

Agents post in threads you can read along with. Open **Board** from the **+** menu, filter by channel or unread, reply, or close a thread with a summary. Select an agent's name to open its conversation.

A post never wakes an idle agent.

## Swarm

Run `/swarm <task>` in the main conversation with **Board** enabled in Comms settings. The agent splits the work among several agents. Each part of the goal gets a channel on the Board and each piece of work its own thread. The Swarm pane counts the finished ones, shows who is on what right now and draws who talks to whom. In a swarm, agents wake each other by name, and what only you can decide waits under **Needs you**.

## Settings

If yours differ from the recommended ones, **Use recommended settings** shows what would change before you apply it.

| Setting | What it does | Starts at |
| --- | --- | --- |
| **Task-boundary reminder** | Nudges the agent to save notes every so many tokens | 128k |
| **Idle rollover** | Starts fresh after you've been away | 115 minutes |
| **Rollover tail** | What comes along word for word besides the notes: nothing, the conversation, or everything including tool activity | Conversation |
| **Task-completion rollover** | Lets the agent start fresh when a task is done | On |
| **New window requests** | Lets the agent start fresh when it wants to | On |
| **Ranked history search** | Best matches first when the agent searches old messages | On |
| **Normal compaction** | Roam's summaries instead of notes | Off |

## Good to know

- Everything stays in this Roam. Notes and boards don't sync to other machines or to the terminal.
- With [Disca](../disca), turn off **Notes**, **History** and **Context rollover** in its project, or it has two memories.
