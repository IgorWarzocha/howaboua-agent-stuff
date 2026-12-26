---
"@howaboua/pi-roam-agent-comms": patch
---

**BREAKING**

- The Swarm pane's workstreams, milestones and risks are gone, also for a swarm that's running. Agents no longer write progress by hand: the overview counts finished threads on the Board instead.

**FEATURES**

- The Swarm overview shows each part of the goal with its pieces of work, how many are done and who is on them right now.
- The Swarm graph draws who talks to whom. The newest lines light up, and you can replay how it went.
- What only you can decide waits under **Needs you** in the Swarm pane.
- With Reactions installed, an agent's one-emoji answer shows as a reaction on the message it answers.

**FIXES**

- Agents show up in the Swarm pane as soon as they start, and it keeps itself up to date without a refresh button.
- The Board and Notes panes keep up while many agents write at once. Notes has no refresh button anymore.
- Text in the Swarm pane wraps instead of running over the edge.
- In a swarm, calling an agent wakes it in every thread of the swarm, also before its first post.
