---
"@howaboua/pi-roam-grok-tools": patch
---

**FEATURES**

- Grok images now support `@` mentions and zoomable viewing, and can be read directly by Imagegen and Bots.
- Agents can inspect non-secret Grok account status, model count and hosted tool toggles (`status`) without triggering sign-in prompts.
- Sharing a Grok provider or a place using one now shows a reminder about shared account access and quota.

**CHANGES**

- Agents are told to call Grok tools directly without relying on a particular code runner.
