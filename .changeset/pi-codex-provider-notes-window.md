---
"@howaboua/pi-codex-provider": patch
---

- Codex now uses the active Notes window for developer messages and compaction, even when the provider loads before Agent Comms.
- Branch summaries no longer resend recordings referenced in the conversation to Astra.
- Automatically redeem expiring Codex reset credits 5, 15, 30 or 60 minutes before expiry. Choose Pi while it's running or System to schedule jobs that can run after Pi closes. Off by default.
- While Persistent mode is active on a GPT-6.3 Astra session, incompatible Agent Comms `new_context({ role })` handoffs are filtered and blocked so the main session stays on Astra Persistent.
