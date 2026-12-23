---
"@howaboua/pi-suggestions": patch
---

- Suggestions can use the current chat model, now the default until you choose another. It sees the whole chat and rereads it from the provider's prompt cache. On Codex this needs Pi Codex Provider.
- Identify cached Codex drafts as composer predictions in a separate thread linked to the chat turn. Use WebSocket first, with HTTP fallback, without reusing the chat’s connection.
