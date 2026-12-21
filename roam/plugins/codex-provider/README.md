# Howaboua Codex

OpenAI and Codex Responses model provider plugin for Pi Roam with ChatGPT Plus/Pro OAuth and API key authentication.

## Features

- Supports `codex` (ChatGPT subscription / WebSocket) and `direct` (OpenAI Responses API) modes.
- Sends PCC Code and Notebook audio to GPT-6.3 Astra in either mode. The combined audio limit is 50 MiB per request. Other models receive a text notice instead.
- Codex reuses a WebSocket response when the conversation continues from the same request prefix. Otherwise it sends the full history.
- Subagents keep their own `session-id` and `x-client-request-id` on Codex and Direct. With caching and Codex subagent headers enabled, they share the main conversation’s prompt cache key. Direct also requires Codex features for this sharing.
- Stores OAuth tokens and API keys encrypted in Pi Roam's Secrets vault.

## Settings

Request options are stored separately from the provider credential record so existing sign-ins remain intact across upgrades.

- **Mode**: Switch between Codex subscription and Direct OpenAI Responses catalogs and routing.
- **Codex subagent headers**: Send the parent thread and subagent name and enable shared prompt cache keys.
- **Verbosity**: Set `text.verbosity` (`low`, `medium`, or `high`) without changing reasoning effort.
- **Verbosity outside Codex**: Scope verbosity overrides on Direct routes to `automatic`, `all`, or `selected` (Codex features only).
- **Codex features in Direct mode**: Enable Codex routing headers, fast mode tiers, and relationship metadata on Direct routes.
- **Responses Lite (Direct routes)**: Apply Responses Lite framing (`additional_tools`, `functions` namespace, `context: all_turns`, `parallel_tool_calls: false`) on supported GPT-6 and GPT-5.6 Direct routes when Codex features are enabled.
- **Fast mode**: Configure processing tier (`off`, `priority`, or `ultrafast`) independently for Astra, Sol, Terra, Luna, and other models. GPT-6.3 Astra maps `ultrafast` to `priority`.
- **Prompt cache**: Pi Roam shows retention and warming controls for models that advertise cache tiers.

Pi-CLI-only features from `pi-codex-provider` (V2 encrypted compaction hooks, OS-scheduled reset credit redemption, idle cache keepalive timers, Daybreak account probing, and footer cache diagnostics) are not exposed because Pi Roam's provider contract does not host those subsystems.
