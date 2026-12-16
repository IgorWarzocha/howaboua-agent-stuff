---
"@howaboua/pi-live-voice": patch
---

- Improved LAN voice call stability and reduced CPU usage during streaming replies by filtering unused Pi events, eliminating redundant JSON/Base64 re-encoding, and handling SSE backpressure without dropping active calls.
- Reduced audio resampling and IPC buffer allocation overhead during Gemini, OpenAI dictation, and Grok voice sessions.
