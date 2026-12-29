# Reactions

Lets people react to finished assistant replies in a conversation without necessarily starting a new turn.

## How reactions work

- **Passive reactions** attach to a finished reply while the conversation is idle and are delivered to the agent alongside the person's next ordinary message (not slash commands or queued sends).
- **Immediate reactions** (`startTurn: true`) start a new turn immediately when selected while idle.
- **Single-emoji assistant replies**: when an assistant answer consists of a single emoji, it tucks neatly under the message it answers.
- Each person's reaction selections are tracked independently per reply; selecting the active reaction again removes it before delivery.

## Personal preferences

Open a chat, then go to **Preferences → Reactions**. You can reorder reactions, hide them or change their keyboard shortcuts. Choose a shared shortcut, set your own or turn it off. Hiding a reaction also disables its shortcut. You can still remove it from a reply.

Chats with the same reactions share your layout. If someone changes what a reaction means or whether it starts a turn, the new set starts with the shared defaults.

## Shared settings

`howaboua.reactions.settings` is an overridable configuration Thing (`override: true`) editable by people in Settings:

- Customize reaction icon, label, order, optional keyboard shortcut (targeting the latest reply while focused in that conversation's composer), and whether a reaction sends immediately.
- Removing all reactions hides the picker; **Restore defaults** restores the four built-in reactions (`OK`, `Reconsider`, `Push`, `Verify`).
