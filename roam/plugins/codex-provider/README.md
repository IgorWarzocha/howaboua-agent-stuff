# Howaboua Codex

Add **Howaboua Codex** and choose an existing Roam sign-in. **OpenAI Codex** uses the subscription transport. **OpenAI → Sign in with ChatGPT** uses Direct OpenAI Responses with Codex features enabled. Select the new **Codex** or **Direct** entry in the model picker. Rename it to distinguish accounts.

The session needs **Use** on both providers. Each request uses the linked sign-in without copying credentials. Manage that sign-in on the original provider. A provider with custom connection or model settings cannot supply a linked sign-in.

Choose **Sign in separately** for independent ChatGPT access with quota and reset controls, or to use an OpenAI API key. Existing accounts keep their sign-ins and names.

## Use an existing proxy

Open **Howaboua Codex → Models**. Without a Howaboua sign-in, open **Codex model settings** directly. Under **Add model**, choose a model on an existing provider to turn on Codex features for it. Repeat for any number of providers and models. If two providers offer the same model, enabling one leaves the other unchanged. Each provider keeps its endpoint and credentials.

Each provider has its own list of saved models. Choose **Off** to suppress Codex features for a model even if Howaboua Direct enables them by default. **Remove (provider default)** deletes that rule. Enabled models share verbosity, Fast mode tiers and the Responses Lite switch. These controls apply to OpenAI Responses requests, not ChatGPT subscriptions or other APIs.

Enable **Responses Lite (custom routes)** only if your proxy accepts that request format. Roam can change another provider’s request body but not its headers. If the proxy requires `x-openai-internal-codex-responses-lite: true`, configure that header on the existing provider only when all requests using that header support it.

## Features

- Supports `codex` (ChatGPT subscription) and `direct` (OpenAI Responses API) modes.
- Sends PCC Code and Notebook audio to GPT-6.3 Astra in either mode. Each clip can be up to 50 MiB. The provider reserves space for the latest tool round before fitting older audio into a 64 MiB decoded PCM16 budget. Other models receive a text notice instead.
- Codex reuses a WebSocket response when the conversation continues from the same request prefix. Otherwise it sends the full history.
- With caching and Codex subagent headers enabled, Codex routes subagents with the main conversation’s `session-id` and prompt cache key. Each child keeps its own `thread-id`, `x-client-request-id` and WebSocket continuation. Direct uses shared routing only when Codex features are enabled.
- Stores OAuth tokens and API keys encrypted in Pi Roam's Secrets vault.

## Settings

**General** contains sign-in and request settings. **Models** applies across providers in the workspace. **Usage** lets subscription administrators check quota and manage resets. **Diagnostics** controls recording. Open **Codex log** in the session to inspect or download its requests.

Settings follow the active route. Switching routes preserves hidden preferences and existing sign-ins. Codex subscriptions use Responses Lite automatically on supported models. Direct routes require both Codex features and the Responses Lite switch.

- **Mode**: Linked providers follow the original sign-in. For separate sign-ins, switch between Codex subscription and Direct OpenAI Responses catalogs and routing.
- **Daybreak** (Codex only, off by default): Use Daybreak on the selected model. If the account catalog does not confirm access for that model, the request stops. Turn Daybreak off to resume ordinary requests.
- **Codex subagent headers**: Send the parent thread and subagent name and enable shared cache routing.
- **Verbosity**: Set `text.verbosity` (`low`, `medium`, or `high`) without changing reasoning effort.
- **Verbosity outside Codex**: Scope verbosity overrides on Direct routes to `automatic`, `all`, or `selected` (Codex features only).
- **Codex features in Direct mode**: Enable Codex routing headers, fast mode tiers, and relationship metadata on Direct routes.
- **Responses Lite (Direct routes)**: Apply Responses Lite framing (`additional_tools`, `functions` namespace, `context: all_turns`, `parallel_tool_calls: false`) on supported GPT-6 and GPT-5.6 Direct routes when Codex features are enabled.
- **Fast mode**: Configure processing tier (`off`, `priority`, or `ultrafast`) independently for Astra, Sol, Terra, Luna, and other models. GPT-6.3 Astra maps `ultrafast` to `priority`.
- **Keep the cache warm** (Codex only, off by default): Send a small request while the main conversation waits for you. Astra, Sol and Terra refresh every 25 or 55 minutes and stop after 240 minutes. Luna refreshes every 2.5 or 4.5 minutes for 5, 10 or 15 minutes. Refreshes use quota and count towards the conversation’s usage. They stop when you reply or a refresh fails, and do not guarantee cache retention.
- **Prompt cache**: Pi Roam shows retention and warming controls for models that advertise cache tiers.

## Compaction

On a Codex subscription, choose how long conversations are compacted under **General → Compaction**:

- **Roam summary** (default): a readable summary that any model can use.
- **Codex V2**: an encrypted OpenAI checkpoint that only Codex can read.
- **Both**: the checkpoint for Codex and a readable summary for other models, at extra cost. Choose it before compacting if you may switch providers.

**Kept user messages** keeps up to 8k, 16k, 32k or 64k tokens of your older messages word for word beside the checkpoint. Roam always keeps the most recent messages too.

If Codex cannot create a checkpoint, Roam writes its own summary. After a Codex V2 checkpoint, other models cannot read the older messages or compact the conversation. Switch back to Codex, choose **Roam summary** and run `/compact` to convert it. Plugins that handle compaction themselves, such as Comms with **Normal compaction** off, take precedence.

## Subscription models and usage

Daybreak Blue and Red appear in the Codex catalog, not Direct. Selecting one does not grant account access. The separate Daybreak switch keeps the current model selected.

Open **Codex dashboard** for the selected provider’s model and settings. With quota access, you can see remaining subscription limits, reset times and credit expiry dates. A Luna Reserve allowance does not enable automatic switching.

**Auto-redeem resets** is on by default and redeems a credit 15 minutes before it expires. Administrators can choose 5, 15, 30 or 60 minutes before expiry. Enabling it within that window can spend a credit immediately, even if quota remains.

The server checks for new credits every 15 minutes and schedules known credits by expiry. It does not install a system job. Your choice stays when you sign in again. If a redemption is interrupted, check usage manually. The server records the attempt before sending it and does not replay it.

## Persistent mode

Select GPT-6.3 Astra on Codex in the main conversation. Between turns, choose **Persistent** in the thinking level menu, then send the task. The menu shows **Persistent** while it’s on. Choose any other level to turn it off. The setting stays with the session. Switching to an unsupported model or route pauses it.

Persistent sets reasoning effort to disabled and gives the agent interruptible sleep and a 24-hour working budget that renews after 12 hours. A final answer still ends the turn. Persistent does not start a background job.

With PCC installed, PCC offers Persistent for every model it covers. On Astra, this plugin still sets the reasoning effort.

The chat shows when Persistent starts, stops or renews its deadline. Expand a row for details. The agent also gets the current UTC time, which the chat leaves out.

## Usage under the message box

With a Codex subscription, the message box shows what’s left of your limits, when they reset and any reset credits. You need permission to manage usage. Turn it off for yourself under **Usage** in the provider’s settings.

## Codex diagnostics

Open **Codex log** to inspect this conversation’s cache activity. Choose **Status** for the last response or **Status + log** to let session readers inspect and download recent requests as JSONL. The worker keeps up to 100 records per conversation in memory for up to 256 conversations. Switching to Status or Off clears the log after the next completed generation.

Records include timing, route, token counts and observed transport or HTTP status, not prompts, credentials, tool arguments or media. Codex also reports retries and whether WebSocket fallback is active. The log cannot distinguish full requests from continuation deltas.
