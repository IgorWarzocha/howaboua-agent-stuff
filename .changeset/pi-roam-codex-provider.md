---
"@howaboua/pi-roam-codex-provider": patch
---

- Reuse a Roam OpenAI Codex or OpenAI ChatGPT sign-in without signing in twice. New model picker labels default to **Codex** or **Direct**.
- Use a separate ChatGPT sign-in or an OpenAI API key. Adjust processing tiers and verbosity, inspect usage and follow cache activity.
- Use Persistent mode with GPT-6.3 Astra on Codex to keep working through long tasks and waits.
- Codex subagents now use the parent’s cache route without sharing its conversation or WebSocket. Codex uses the same connection and stream timeouts as the terminal provider.
- Responses Lite resizes oversized images before sending them. The Codex log shows WebSocket retries and fallback to SSE.
- Keep the latest tool audio when trimming earlier clips for Astra.
- Changing reset settings before redemption no longer blocks the unused credit.
- Open **Howaboua Codex → Models** to add existing OpenAI Responses models without signing in again. Manage each provider’s models separately and share verbosity, Fast mode and optional Responses Lite settings across enabled models.
- Switch between General, Models, Usage and Diagnostics without leaving provider settings.
- Codex stops waiting after 30 seconds without tool progress, including when the call arrives but the response never finishes. An interrupted proposal is not replayed.
- Keep the Codex prompt cache warm while you’re away. Off by default, because it uses quota.
- Changing the reasoning level in a chat no longer discards the prompt cache on models that can change it midway.
- Prepare each turn’s prompt with Codex before the first response.
- Compact long Codex conversations into an encrypted checkpoint, a readable summary or both. Choose how many of your older messages to keep word for word.
- GPT-6.3 Astra can hear recordings you dictate with Live Voice.
- GPT-6.3 Astra keeps its earlier tools when a tool is added mid-session, such as by turning on Persistent mode.
