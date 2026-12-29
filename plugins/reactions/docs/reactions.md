# Reactions

Lets people react to finished assistant replies in a conversation without necessarily starting a new turn.

## How reactions work

- **Passive reactions** attach to a finished reply while the conversation is idle and are delivered to the agent alongside the person's next ordinary message (not slash commands or queued sends).
- **Immediate reactions** (`startTurn: true`) start a new turn immediately when selected while idle.
- **Single-emoji assistant replies**: when an assistant answer consists of a single emoji, it tucks neatly under the message it answers.
- Each person's reaction selections are tracked independently per reply; selecting the active reaction again removes it before delivery.

## Settings

`howaboua.reactions.settings` is an overridable configuration Thing (`override: true`) editable by people in Settings:

- Customize reaction icon, label, order, optional keyboard shortcut (targeting the latest reply while focused in that conversation's composer), and whether a reaction sends immediately.
- Removing all reactions hides the picker; **Restore defaults** restores the four built-in reactions (`OK`, `Reconsider`, `Push`, `Verify`).
