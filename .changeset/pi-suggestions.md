---
"@howaboua/pi-suggestions": patch
---

**BREAKING**

- Suggestions are now on if you never set them, and count towards your model usage. Turn them off in `/suggestions`.

**FEATURES**

- Suggestions use the current chat model until you choose another. It sees the whole chat and rereads it from the provider’s prompt cache. On Codex this needs Pi Codex Provider.

**FIXES**

- Codex drafts run in their own thread, so they don’t disturb the chat.
