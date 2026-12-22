---
"@howaboua/pi-roam-codex-provider": patch
---

- Use ChatGPT sign-in or an OpenAI API key. Adjust processing tiers and verbosity, inspect usage and follow cache activity.
- Use Persistent mode with GPT-6.3 Astra on Codex to keep working through long tasks and waits.
- Codex subagents now use the parent’s cache route without sharing its conversation or WebSocket. Codex uses the same connection and stream timeouts as the terminal provider.
- Responses Lite resizes oversized images before sending them. The Codex log shows WebSocket retries and fallback to SSE.
- Keep the latest tool audio when trimming earlier clips for Astra.
- Changing reset settings before redemption no longer blocks the unused credit.
- Enable Codex features for an existing OpenAI Responses model without another sign-in. Configure verbosity, Fast mode and optional Responses Lite for your chosen routes.
- Codex reports a stalled tool call after 30 seconds without argument progress instead of waiting for the general stream timeout.
