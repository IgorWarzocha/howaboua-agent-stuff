---
"@howaboua/pi-roam-codex-provider": patch
---

**FEATURES**

- Other Roam plugins can read and switch Persistent mode when the Codex provider offers it.
- Choose **Codex Fast mode** for a project or a single session, including its subagents. Your ChatGPT account’s settings still apply unless you override them.

**FIXES**

- Persistent waits for your saved choice before showing On or Off and checks the main conversation again before saving.
- When Codex drops the connection or is overloaded while an agent is writing a tool call, the agent tries again instead of stopping.
- When Codex refuses halfway through a tool call, the error says why, such as its cybersecurity filter.
