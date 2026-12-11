---
"@howaboua/pi-codex-provider": patch
---

- Removed hidden 3-minute and 5-minute automatic recovery caps so raising or disabling `retry.provider.maxRetryDelayMs` honors longer server-requested overload and rate-limit waits (such as 5-minute cooldowns) without stopping early or triggering premature outer retries.
- Aligned provider overload, capacity, and rate-limit retries with OpenAI Codex: provider retries for `server_is_overloaded`, `policy_capacity_unavailable`, and non-quota HTTP 429 run only when the server provides `Retry-After` advice, and WebSocket fallback uses a `max(5m, Retry-After)` SSE cooldown after exhausting configured retries.
