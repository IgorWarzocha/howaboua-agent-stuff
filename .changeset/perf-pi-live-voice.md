---
"@howaboua/pi-live-voice": patch
---

- LAN voice calls use less CPU while streaming replies. Slow connections no longer lose tool completion events that could leave Pi Pet showing a running tool.
- The LAN browser shows a shortened preview of oversized Pi events instead of dropping them.
- Gemini, OpenAI dictation and Grok voice sessions use fewer temporary audio buffers.
