# @howaboua/pi-codex-provider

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
