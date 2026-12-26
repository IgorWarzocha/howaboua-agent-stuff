---
"@howaboua/pi-roam-bots": patch
---

**BREAKING**

- An agent with a name of its own, such as Disca or a bot in its own chat, now gets a turn when another bot says its name, also without @. That counts towards your model usage. For any other chat it still takes `@Pi`.
- There's no name to fill in any more when you make a bot. You find one together, and can change it in its settings.

**FEATURES**

- Make a bot from the **New** menu or in a project with one click. It gets its own chat, which opens right away. You no longer have to start a chat first.
- A bot can have an animated pet as its picture: one you have from ChatGPT or Codex, or one it makes itself. It shows whether the bot is working, waiting for you or stuck, in the sidebar and beside the message box in its own chat. Tell the bot which one to use.
- The sidebar lists your bots under **Bots**, whichever project they live in, and shows their pictures beside their names. In a project, its bots always stand above the other chats.

**FIXES**

- When an agent writes a bot directly and then sums up in its own chat, the bot no longer gets a second turn for the same news.
- News for a bot that is busy no longer shows up in its queue as a message from "Someone". It arrives once the bot is free.
- Bots and guests see the agent under its own name instead of "Pi".
- What Disca says on Discord no longer goes to a bot that reads along in Roam, and no longer wakes it.
