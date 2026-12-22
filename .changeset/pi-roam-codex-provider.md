---
"@howaboua/pi-roam-codex-provider": patch
---

- Use ChatGPT sign-in or an OpenAI API key. Adjust processing tiers and verbosity, inspect usage and follow cache activity.
- Use Persistent mode with GPT-6.3 Astra on Codex to keep working through long tasks and waits.
- Codex subagents now use the parent’s cache route without sharing its conversation or WebSocket. Codex uses the same connection and stream timeouts as the terminal provider.
- Responses Lite resizes oversized images before sending them. The Codex log shows WebSocket retries and fallback to SSE.
- Keep the latest tool audio when trimming earlier clips for Astra.
- Changing reset settings before redemption no longer blocks the unused credit.
