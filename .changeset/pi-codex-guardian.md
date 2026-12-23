---
"@howaboua/pi-codex-guardian": patch
---

**FEATURES**

- Guardian can ask you before a call runs, with `"action": "ask"`. You see the exact command or input.
- Leave `tool` out to cover every shell command, use `*` for whole families of tools, and match the command or input with `pattern`. Your existing rules keep working.
- Choose any model you’re signed in to as the reviewer, for every chat model. Codex’s own reviewer stays the default.

**FIXES**

- Codex reviews belong to the exact turn that asked for the call, also when several calls share a turn.
