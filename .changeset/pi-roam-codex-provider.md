---
"@howaboua/pi-roam-codex-provider": patch
---

**BREAKING**

- Persistent moved out of the thinking level menu. Use the infinity button next to the model picker to turn it on or off without changing your thinking level.

**FIXES**

- When Codex drops the connection or is overloaded while an agent is writing a tool call, the agent tries again instead of stopping.
- When Codex refuses halfway through a tool call, the error says why, such as its cybersecurity filter.
