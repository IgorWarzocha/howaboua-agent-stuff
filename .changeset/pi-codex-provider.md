---
"@howaboua/pi-codex-provider": patch
---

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
