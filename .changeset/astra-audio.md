---
"@howaboua/pi-codex-provider": minor
---

- Added GPT-6.3 Astra with audio input, Fast mode and mid-conversation reasoning changes.
- Added `/persistent` for long-running tasks on GPT-6.3 Astra. Toggle it on the current session branch without changing your usual thinking level.
- When audio exceeds the limit, Pi's OpenAI V2 compaction drops clips Astra has already heard, newest first. Codex drops the oldest first. Pi's order keeps more of the prompt eligible for cache reuse.
