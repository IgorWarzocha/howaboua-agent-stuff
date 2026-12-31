# Reactions

Lets people react to finished assistant replies in a conversation without necessarily starting a new turn.

## How reactions work

- **Passive reactions** attach to a finished reply while the conversation is idle and are delivered to the agent alongside the person's next ordinary message (not slash commands or queued sends).
- **Immediate reactions** (`startTurn: true`) start a new turn immediately when selected while idle.
- **Single-emoji assistant replies**: when an assistant answer consists of a single emoji, it tucks neatly under the message it answers.
- Each person's reaction selections are tracked independently per reply; selecting the active reaction again removes it before delivery.

In either reaction editor, search for an emoji beside **Icon**, paste one, or type a shortcode such as `:robot:` for 🤖.

## Personal preferences

In **Preferences → Reactions**, choose **Start with the four defaults** to make your own list, even with no chat open. Or open a chat first and choose **Use this picker across chats** to copy its visible reactions, order and shortcuts.

You can add, edit, reorder or remove reactions. Your list follows you across projects without changing anyone else’s picker. A reaction set to **Send right away** appears only where the chat allows that same immediate icon and label. Disabling reactions in a chat also disables your personal picker there.

Until you choose a personal list, you can reorder or hide reactions and change shortcuts for each set of chat reactions. **Use each chat’s reactions** deletes your personal list after confirmation and restores those layouts.

## Shared settings

`howaboua.reactions.settings` is an overridable configuration Thing (`override: true`) editable by people in Settings:

- Customize reaction icon, label, order, optional keyboard shortcut (targeting the latest reply while focused in that conversation's composer), and whether a reaction sends immediately.
- Removing all reactions hides the picker; **Restore defaults** restores the four built-in reactions (`OK`, `Reconsider`, `Push`, `Verify`).
