---
"@howaboua/pi-roam-cards": patch
---

**FEATURES**

- Cards can include recent images, mentions and files from the chat.
- Everyone in the chat can share a checklist, choice or number. Other inputs stay private to each account.
- With Feed installed, cards can appear in posts and their buttons can send replies to the thread.
- Agents can now read back live shared checklist, choice and number state from cards in the conversation (`state`).

**CHANGES**

- When you reply through a card, a busy agent gets your answer at its next step.
- Card drafts are now private to your account. Older drafts stay in the browser but won’t reopen, so you’ll need to fill those cards in again.
- Cards are available in top-level conversations only. Subagents no longer receive the card tools or drawing guidance.

**FIXES**

- Cards no longer stay blank when the browser can’t read a stylesheet. Thanks @sounfury!
- Showing a card no longer tells the agent to end its turn while it still has work to do.
- Agents are told to use a widget for games and standalone pages only when widgets are available.
- The agent can recover the card instructions if it missed them the first time.
- Cards no longer get rejected for adding a unit such as “kg” to a value from a list.
- Removed the unused **Agents in here can change this** switch from Cards settings.
