# Routines

Things your agent does on a schedule. Small scripts do the checking, so you only hear about it when there is something to hear.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-routines
```

Then ask:

> Check Hacker News every hour and tell me when somebody mentions Pi Roam.

The agent does the job once, saves the script that worked and sets the time. From then on **the script runs without the agent**, so a check that finds nothing costs nothing.

## Code, words or both

| Ask for | What happens |
| --- | --- |
| "Tell me when Pi Roam is mentioned on Hacker News" | A script checks and posts what it finds. No model runs. |
| "Every Friday at 4, sum up what I shipped" | The agent does it at that time and posts its answer. |
| "When a new issue comes in, check if it's a duplicate" | A script looks for new issues. Only when there is one does the agent get to work. |

**The chat stays small.** The agent does this work aside, in a fresh conversation with your instructions, what the script found and its last few reports. Only the answer lands in your chat. You see every post, while the agent gets one short note about the ones it hasn't read and can look up the rest. When something does need the chat, the agent can do it there instead.

Scripts can use whatever the agent can, such as MCP servers, web search and the shell.

**The agent can suggest routines too.** They wait in your Inbox and start only when you say yes. A no counts for good, unless you ask for it yourself.

## What a script can do

- **Stay quiet.** Nothing shows up in the conversation.
- **Post.** Send the result to the chat, to [Feed](../feed/) if installed, or to both. A script can post without starting an agent turn.
- **Finish.** "Tell me when this PR is merged" stops by itself once it has told you.
- **Start the agent**, for things that need a judgement. That costs a turn. The panel shows how much.

A script remembers what it told you before. What is already there when you set it up counts as seen.

If a run fails, it tries again after five minutes. If that fails too, the routine pauses and the agent is told why, so it can fix the script or ask you.

## When

Ask in your own words. The agent sets one of these: every so many minutes, hours or days (5 minutes at least with a script, 15 without), daily, on weekdays or on chosen days at a time, or once, also "in 10 minutes". Times follow the time zone you name, otherwise the one of the machine Roam runs on, also when the clocks change.

If Roam was off at the time, a routine runs once when it is back.

## Look after them

If you own the Pi, open **Routines** near the top of the sidebar. The overview groups routines by status and shows the chat, schedule, latest result and next run. Select a chat name to open it.

Use the row controls to pause, resume, run or delete a routine. Expand a row to see recent runs. Open an individual run for its output, or switch to **Prompt**, **Script** or **Memory** to inspect how the routine works. To change it, tell the agent.

From a conversation, **+ → Routines** opens the side pane for that chat or all chats.

The panel is for the owners of the Pi. Everyone else can ask the agent.

## Good to know

- A script can use the tools its agent has, with the same permissions, also while you are away.
- Routines belong to their conversation. Removing it removes them. While it is archived they don't run.
- It needs Code Mode. It works with and without [PCC](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/roam/plugins/codex-conversion).
- To keep routines away from agents somewhere, turn off **Routines** under Agent tools there.

Scheduling follows the approach of Mario Zechner's [pi-roam-automation](https://github.com/badlogic/pi-roam-automation).
