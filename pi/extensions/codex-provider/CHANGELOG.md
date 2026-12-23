# @howaboua/pi-codex-provider

## 0.1.6

**FEATURES**

- With Pi Codex Conversion 6.1, `/persistent` works on any model and no longer switches you to GPT-6.3 Astra. Without it, nothing changes.

## 0.1.5

**BREAKING**

- Reset credits that are about to expire are now redeemed for you, 15 minutes before they expire, while Pi is open. This happens even if you have quota left. Turn it off or change the time in `/openai-codex`.
- Intelligent prewarming is now on if you never set it.
- Codex V2 compaction keeps 16k tokens of your own messages instead of 64k if you never chose an amount.

**FEATURES**

- A system job can redeem expiring credits when Pi is closed.
- `/openai-codex recommended` shows what differs from the recommended settings and applies it if you agree.
- Suggestions can draft your next message from the Codex request that’s already in the prompt cache.
- `/persistent` from another model switches the session to GPT-6.3 Astra. While it’s on, `/mode` and fresh context windows keep the session on Astra.

**FIXES**

- GPT-6.3 Astra no longer loses `bash`, `read` and its other tools when something adds a tool mid-session, such as turning on Persistent mode. Thanks to @tmustier for finding the cause and the fix.
- Codex stops waiting after 30 seconds without progress on a tool call. The interrupted call is never repeated.
- Codex uses the current Notes window even when the provider loads before Agent Comms.
- Notes no longer take up space reserved for your own messages during V2 compaction.
- Branch summaries no longer send your recordings to Astra again.

## 0.1.4

- **Breaking:** Use `/openai-codex` instead of `/codex-provider`. Existing subcommands are unchanged.
- **Intelligent prewarming** can open a Codex connection while you type, without sending a prompt. It’s off by default.
- The status line shows how long until each quota resets, in days, hours or minutes.
- Codex uses less CPU while streaming replies and recording usage. Replayed requests no longer bring back fields removed since the previous response.

## 0.1.3

- Updated package dependencies.

## 0.1.2

- The npm package now ships minified JavaScript to reduce download size.

  - GPT-6.3 Astra now receives recordings from Pi Live Voice directly in your message, alongside any typed instructions.
  - When a prompt starts without an open Codex WebSocket, Pi now connects while preparing the prompt. This sends no extra model request.
  - Fixed Codex V2 compaction repeating earlier messages when an extension edits a new prompt or inserts temporary context between messages, including after you resume a session.
  - Fixed Pi compaction failures on Responses Lite models such as GPT-6.2 Sol when summary requests omitted the required reasoning context.
  - Codex V2 compaction now works with Pi’s standard Responses stream on compatible endpoints and keeps the system prompt on both standard and Lite routes.
  - Custom Responses Lite routes now apply model, thinking-level and request settings in Pi’s usual order, including routing and privacy preferences. They also respect Pi’s cache settings for session headers.
  - Codex V2 and Both now offer an 8k token budget for **Kept user messages**. The default remains 64k.
  - Reasoning-drop notices take less space in saved sessions and still report the exact count and distinct reasons.
  - Codex V2 can now reuse the previous request during compaction when it can verify which messages an extension added temporarily.

## 0.1.1

- GPT-6.3 Astra now uses Pi's built-in model settings, including image limits and supported reasoning levels.

## 0.1.0

- Added GPT-6.3 Astra with audio input, Fast mode and mid-conversation reasoning changes.
- Added `/persistent` for long-running tasks on GPT-6.3 Astra. Toggle it on the current session branch without changing your usual thinking level.
- When audio exceeds the limit, Pi's OpenAI V2 compaction drops clips Astra has already heard, newest first. Codex drops the oldest first. Pi's order keeps more of the prompt eligible for cache reuse.

## 0.0.3

- Removed hidden 3-minute and 5-minute automatic recovery caps so raising or disabling `retry.provider.maxRetryDelayMs` honors longer server-requested overload and rate-limit waits (such as 5-minute cooldowns) without stopping early or triggering premature outer retries.
- Aligned provider overload, capacity, and rate-limit retries with OpenAI Codex: provider retries for `server_is_overloaded`, `policy_capacity_unavailable`, and non-quota HTTP 429 run only when the server provides `Retry-After` advice, and WebSocket fallback uses a `max(5m, Retry-After)` SSE cooldown after exhausting configured retries.

## 0.0.2

- Updated package dependencies.

## 0.0.1

- Initial release with Codex WebSocket continuation, Responses Lite, native Codex V2 compaction (V1 removed), Fast Mode, Daybreak, verbosity, cache diagnostics, agent relationships, and quota tracking.
- Uses Pi's Codex login and works with stock Pi tools or Pi Codex Conversion's execution modes.
- Fixes browser login retries that could fail with a state mismatch after an earlier login.
- Serves native summaries of opaque Codex V2 checkpoints through `./compaction` and `@howaboua/pi-codex-wire/compaction`.
- Pi session totals now include native checkpoint summaries and generated keepalive. Codex session analysis includes those requests on renamed Codex providers.
