# Howaboua Codex

Sign in with ChatGPT for Codex or use an OpenAI API key for Direct OpenAI Responses.

## Use an existing proxy

Open **Codex features (custom routes)** in Roam settings. Choose the model on your existing provider and select **On**. No additional sign-in is needed. The rule applies to that provider and model only. It changes neither the endpoint nor the credentials.

Set **Verbosity** and **Fast mode** for the models you enabled. Turn on **Responses Lite (custom routes)** only if your proxy accepts that format. Roam applies these settings to OpenAI Responses requests, not to ChatGPT subscriptions or other APIs. **Off** suppresses Howaboua Direct defaults for that model. **Provider default** removes the rule.

## Features

- Supports `codex` (ChatGPT subscription) and `direct` (OpenAI Responses API) modes.
- Sends PCC Code and Notebook audio to GPT-6.3 Astra in either mode. Each clip can be up to 50 MiB. The provider reserves space for the latest tool round before fitting older audio into a 64 MiB decoded PCM16 budget. Other models receive a text notice instead.
- Codex reuses a WebSocket response when the conversation continues from the same request prefix. Otherwise it sends the full history.
- With caching and Codex subagent headers enabled, Codex routes subagents with the main conversation’s `session-id` and prompt cache key. Each child keeps its own `thread-id`, `x-client-request-id` and WebSocket continuation. Direct uses shared routing only when Codex features are enabled.
- Stores OAuth tokens and API keys encrypted in Pi Roam's Secrets vault.

## Settings

Settings follow the active route. Switching routes preserves hidden preferences and existing sign-ins. Codex subscriptions use Responses Lite automatically on supported models. Direct routes require both Codex features and the Responses Lite switch.

- **Mode**: Switch between Codex subscription and Direct OpenAI Responses catalogs and routing.
- **Daybreak** (Codex only, off by default): Use Daybreak on the selected model. If the account catalog does not confirm access for that model, the request stops. Turn Daybreak off to resume ordinary requests.
- **Codex subagent headers**: Send the parent thread and subagent name and enable shared cache routing.
- **Verbosity**: Set `text.verbosity` (`low`, `medium`, or `high`) without changing reasoning effort.
- **Verbosity outside Codex**: Scope verbosity overrides on Direct routes to `automatic`, `all`, or `selected` (Codex features only).
- **Codex features in Direct mode**: Enable Codex routing headers, fast mode tiers, and relationship metadata on Direct routes.
- **Responses Lite (Direct routes)**: Apply Responses Lite framing (`additional_tools`, `functions` namespace, `context: all_turns`, `parallel_tool_calls: false`) on supported GPT-6 and GPT-5.6 Direct routes when Codex features are enabled.
- **Fast mode**: Configure processing tier (`off`, `priority`, or `ultrafast`) independently for Astra, Sol, Terra, Luna, and other models. GPT-6.3 Astra maps `ultrafast` to `priority`.
- **Prompt cache**: Pi Roam shows retention and warming controls for models that advertise cache tiers.

## Compaction

Roam chooses which recent entries to keep before asking plugins for a text summary. The public hook cannot store and replay a separate encrypted Codex checkpoint. **Codex V2**, **Both** and the **Kept user messages** budget (8k–64k tokens alongside that checkpoint) are therefore unavailable. Neither the model context window nor an Agent Comms Notes handoff sets that budget.

## Subscription models and usage

Daybreak Blue and Red appear in the Codex catalog, not Direct. Selecting one does not grant account access. The separate Daybreak switch keeps the current model selected.

Open **Codex dashboard** for the selected provider’s model and settings. With quota access, you can see remaining subscription limits, reset times and credit expiry dates. A Luna Reserve allowance does not enable automatic switching.

**Auto-redeem resets** is off by default. Administrators can choose 5, 15, 30 or 60 minutes before expiry. Enabling it within that window can spend a credit immediately, even if quota remains.

The server checks for new credits every 15 minutes and schedules known credits by expiry. It does not install a system job. After a new sign-in, enable it again if needed. If a redemption is interrupted, check usage manually. The server records the attempt before sending it and does not replay it.

## Persistent mode

Select GPT-6.3 Astra on Codex in the main conversation. Between turns, use **Persistent** in the composer, then send the task. The setting stays with the session. Switching to an unsupported model or route pauses it.

Persistent sets reasoning effort to disabled and gives the agent interruptible sleep and a 24-hour working budget that renews after 12 hours. A final answer still ends the turn. Persistent does not start a background job.

The transcript shows when Persistent starts, stops or renews its deadline. Expand a status row for details. Clock reminders show the current UTC time. Codex receives these notices as developer messages.

## Codex diagnostics

Open **Codex log** to inspect this conversation’s cache activity. Choose **Status** for the last response or **Status + log** to let session readers inspect and download recent requests as JSONL. The worker keeps up to 100 records per conversation in memory for up to 256 conversations. Switching to Status or Off clears the log after the next completed generation.

Records include timing, route, token counts and observed transport or HTTP status, not prompts, credentials, tool arguments or media. Codex also reports retries and whether WebSocket fallback is active. The log cannot distinguish full requests from continuation deltas. Diagnostics do not send idle keepalive requests.
