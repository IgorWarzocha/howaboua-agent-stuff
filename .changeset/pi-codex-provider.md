---
"@howaboua/pi-codex-provider": patch
---

**CHANGES**

- Choose **Automatic**, **On** or **Off** for Daybreak in `/openai-codex`. Automatic follows your account default. This replaces Daybreak Blue and Daybreak Red in the model picker. Existing sessions on those models keep working.
- If an HTTP connection is refused, Codex can keep trying until it connects or you cancel. Background compaction still has a retry limit.

**FIXES**

- A pause while Codex prepares a tool call no longer cuts the response short after 30 seconds.
- With Suggestions on, Codex can send just your next message instead of resending the whole conversation. Thanks @Serali-Nerri.
- Persistent mode names the model it needs without directing you to a separate extension.
- **Daybreak** now checks access as a current Codex version. It asked as an old one, which could leave out GPT-6.2 and GPT-6.3 Astra.
- If Codex drops the connection or reports an overload while the agent prepares a tool call, Pi can try again. At the 60-minute connection limit, the error confirms that the interrupted call didn't run.
- When a delay exceeds Pi's automatic retry limit, you see how long Codex asked you to wait and when to try again.
- When Codex refuses halfway through a tool call, the error says why, such as its cybersecurity filter.
