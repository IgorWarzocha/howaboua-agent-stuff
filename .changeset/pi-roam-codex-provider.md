---
"@howaboua/pi-roam-codex-provider": patch
---

**BREAKING**

- Persistent moved out of the thinking level menu. Use the infinity button next to the model picker to turn it on or off without changing your thinking level.

**FEATURES**

- Another agent can send `/persistent <task>` to use Persistent for one turn, even in a reply. Your chat's Persistent setting stays as you left it.

**FIXES**

- Codex usage sits closer to the model picker and no longer makes the message box jump when you switch chats.
- When Codex drops the connection or is overloaded while an agent is writing a tool call, the agent tries again instead of stopping.
- When Codex refuses halfway through a tool call, the error says why, such as its cybersecurity filter.
