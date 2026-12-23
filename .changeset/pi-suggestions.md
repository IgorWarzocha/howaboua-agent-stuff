---
"@howaboua/pi-suggestions": patch
---

- Suggestions are on by default and use your model’s quota. Turn them off in `/suggestions`. A saved choice stays as it is.
- Suggestions can use the current chat model, now the default until you choose another. It sees the whole chat and rereads it from the provider's prompt cache. On Codex this needs Pi Codex Provider.
- Identify cached Codex drafts as composer predictions in a separate thread linked to the chat turn. Use WebSocket first, with HTTP fallback, without reusing the chat’s connection.
