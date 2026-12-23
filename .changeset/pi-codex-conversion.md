---
"@howaboua/pi-codex-conversion": patch
---

**FIXES**

- Auto reasoning no longer breaks the prompt cache if you use Pi's `openai` provider with Sign in with ChatGPT. That sign-in can't change effort in the middle of a chat, so the agent doesn't get the tool there. API keys, the Codex login and Claude aren't affected.
