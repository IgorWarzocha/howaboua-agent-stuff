---
"@howaboua/pi-codex-provider": patch
---

- Suggestions can draft your next message from the Codex request already in the prompt cache.
- Expiring Codex reset credits are redeemed for you, 15 minutes before they expire, while Pi is open. Choose 5, 15, 30 or 60 minutes, let a system job do it when Pi is closed, or turn it off in `/openai-codex`.
- Intelligent prewarming is on by default, and Codex V2 compaction keeps 16k of your messages instead of 64k. Saved settings stay as they are. `/openai-codex recommended` shows what differs and applies it if you agree.
- While Persistent mode is active on a GPT-6.3 Astra session, incompatible Agent Comms `new_context({ role })` handoffs are filtered and blocked and `/mode` switches keep the live Persistent session on Astra. Running `/persistent` from another model switches the session to GPT-6.3 Astra automatically.
- Codex now uses the active Notes window for developer messages and compaction, even when the provider loads before Agent Comms.
- Keep Codex suggestion requests separate from the active chat’s turn state while reusing its cached input.
- Branch summaries no longer resend recordings referenced in the conversation to Astra.
- Codex stops waiting after 30 seconds without tool progress, including when the call arrives but the response never finishes. An interrupted proposal is not replayed.
- Codex V2 still reads custom text notes during compaction, but they no longer take space reserved for verbatim user messages.
- GPT-6.3 Astra no longer loses `bash`, `read` and its other tools when something adds a tool mid-session, such as turning on Persistent mode. Thanks to @tmustier for finding the cause and the fix.
