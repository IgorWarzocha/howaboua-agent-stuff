---
"@howaboua/pi-github-watch": patch
---

- GitHub Watch now delivers updates at the agent's next step instead of waiting for the current turn to finish.
- Edits to the Codex bot's running review summary no longer trigger duplicate feedback alerts.
- Watch repositories on the GitHub host configured with `GH_HOST`. If GitHub repeats a page cursor, the watch pauses instead of requesting the same pages indefinitely.
- Retry rate limits and GitHub server errors after 1, 2, 4 and 8 minutes. Check for updates immediately when resuming a paused watch.
