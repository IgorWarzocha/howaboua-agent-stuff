---
"@howaboua/pi-roam-codex-provider": patch
---

**BREAKING**

- The usage line and its "Usage under the message box" switch are gone. Check your limits and reset times under Usage in your ChatGPT account settings or in the Codex dashboard.
- Persistent moved out of the thinking level menu. Use the infinity button next to the model picker to turn it on or off without changing your thinking level.

**FEATURES**

- Another agent can send `/persistent <task>` to use Persistent for one turn, even in a reply. Your chat's Persistent setting stays as you left it.

**FIXES**

- The message box no longer jumps when Codex loads your limits after you switch chats.
- When Codex drops the connection or is overloaded while an agent is writing a tool call, the agent tries again instead of stopping.
- When Codex refuses halfway through a tool call, the error says why, such as its cybersecurity filter.
