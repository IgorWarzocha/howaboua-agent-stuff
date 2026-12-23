---
"@howaboua/pi-roam-codex-conversion": patch
---

**FIXES**

- Auto reasoning no longer breaks the prompt cache with Roam's OpenAI provider signed in with ChatGPT. That sign-in can't change effort in the middle of a chat, so the agent doesn't get the tool there.
