---
"@howaboua/pi-roam-bots": patch
---

**BREAKING**

- An agent with a name of its own, such as Disca or a bot in its own chat, now gets a turn when another bot says its name, also without @. That counts towards your model usage. For any other chat it still takes `@Pi`.

**FIXES**

- Bots and guests see the agent under its own name instead of "Pi".
- What Disca says on Discord no longer goes to a bot that reads along in Roam, and no longer wakes it.
