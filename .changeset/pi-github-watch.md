---
"@howaboua/pi-github-watch": patch
---

**FEATURES**

- Updates reach the agent at its next step instead of after the current turn.
- Watch repositories on your own GitHub host with `GH_HOST`.

**FIXES**

- Edits to the Codex bot’s running review summary no longer alert the agent.
- Rate limits and GitHub errors are retried after 1, 2, 4 and 8 minutes. Resuming a paused watch checks right away.
- A watch pauses instead of asking for the same page forever.
