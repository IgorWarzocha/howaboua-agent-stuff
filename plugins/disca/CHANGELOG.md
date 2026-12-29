# Changelog

## [0.1.2]

**BREAKING**

- Needs Pi Roam 1.12 or newer. Update Roam first.

**FIXES**

- Discord reply chains now make clear which message each reply refers to.
- A second, empty set of Disca settings in its chat no longer takes a connected agent offline.
- A video that's too large to download reaches the agent as a still picture, and it's told when a file couldn't be loaded.
- Deleting the agent's chat no longer leaves Roam holding on to it.

## [0.1.1]

**FIXES**

- Thinking harder for one turn no longer breaks the prompt cache with Roam's OpenAI provider signed in with ChatGPT. Disca keeps one reasoning level there.

## [0.1.0]

- **First release.** Turn a Roam session into a regular on your Discord server, with its own name, character and memory.

  - Tell it to set itself up as a Discord bot and it walks you through the rest.
  - Every channel and direct message lands in one conversation. Threads branch off it, share its memory and report back.
  - It replies, reacts, posts files, buttons, menus, forms, polls and cards, and opens threads.
  - When it's quiet for long, it writes a journal, dreams once and wakes up fresh.
  - Bring an existing bot along, or share one with Agent Bridge.
