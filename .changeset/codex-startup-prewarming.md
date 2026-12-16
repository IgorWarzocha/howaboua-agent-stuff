---
"@howaboua/pi-codex-provider": patch
---

- **Breaking:** Use `/openai-codex` instead of `/codex-provider`. Existing subcommands are unchanged.
- **Intelligent prewarming** can open a Codex connection while you type, without sending a prompt. It’s off by default.
- The status line shows how long until each quota resets, in days, hours or minutes.
- Codex uses less CPU while streaming replies and recording usage. Replayed requests no longer bring back fields removed since the previous response.
