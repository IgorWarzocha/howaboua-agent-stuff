---
"@howaboua/pi-roam-cards": patch
---

**FEATURES**

- Cards can include recent images, mentions and files from the chat.
- Everyone in the chat can share a checklist, choice or number. Other inputs stay private to each account.
- With Feed installed, cards can appear in posts and their buttons can send replies to the thread.
- Agents can now read back live shared checklist, choice and number state from cards in the conversation (`state`).

**CHANGES**

- Card drafts are now private to your account. Older drafts stay in the browser but won’t reopen, so you’ll need to fill those cards in again.

**FIXES**

- Agents are told to use a widget for games and standalone pages only when widgets are available.
- The agent can recover the card instructions if it missed them the first time.
- Cards no longer get rejected for adding a unit such as “kg” to a value from a list.
- Removed the unused **Agents in here can change this** switch from Cards settings.
- Cards now appear even when the browser blocks access to a stylesheet or the page theme cannot be read.
