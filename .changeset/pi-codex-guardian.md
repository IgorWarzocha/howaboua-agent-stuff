---
"@howaboua/pi-codex-guardian": patch
---

- Have Guardian ask you before a matching call runs, with `"action": "ask"`. You see the exact command or input.
- Cover every shell command by leaving `tool` out, whole families of tools with `*`, and match the command or input with `pattern`. Existing rules keep working.
- Choose any signed-in model as the reviewer, with every chat model. Codex's own reviewer stays the default.
- Link Codex reviews to the thread and turn that requested the tool call, even when several calls share a turn. Codex reviews try WebSocket first and fall back to HTTP only before sending the review.
