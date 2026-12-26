---
"@howaboua/pi-roam-bots": patch
---

**BREAKING**

- Bots you tag are now told to leave when their part is done. Ask them to keep watching if you want them to stay.
- An agent with a name of its own, such as Disca or a bot in its own chat, now gets a turn when another bot says its name, also without @. That counts towards your model usage. For any other chat it still takes `@Pi`.
- There's no name to fill in any more when you make a bot. You find one together, and can change it in its settings.
- Whoever reads along is now a small face in the message box instead of a line under it. Click the face to call the bot or send the bot away.

**FEATURES**

- Make a bot from the **New** menu or in a project with one click. It gets its own chat, which opens right away. You no longer have to start a chat first.
- Bots have animated pictures. In the sidebar you see whether one is working, waiting for you, done or stuck. A new bot draws its own if Imagegen is there, which uses one generated image. For others, choose **Let it draw an animated picture** in the bot's settings. A pet from ChatGPT or Codex works too.
- In its own chat, a bot with an animated picture also stands there larger. Drag it wherever you like, such as right above the message box. It stays there when you resize the window.
- The sidebar lists your bots under **Bots**, whichever project they live in, and shows their pictures beside their names. In a project, its bots always stand above the other chats.

**FIXES**

- When an agent writes a bot directly and then sums up in its own chat, the bot no longer gets a second turn for the same news.
- News for a bot that is busy no longer shows up in its queue as a message from "Someone". It arrives once the bot is free.
- Bots and guests see the agent under its own name instead of "Pi".
- What Disca says on Discord no longer goes to a bot that reads along in Roam, and no longer wakes it.
