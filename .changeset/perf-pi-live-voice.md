---
"@howaboua/pi-live-voice": patch
---

- Improved LAN voice call stability and reduced CPU usage during streaming replies by filtering unused Pi events, eliminating redundant JSON/Base64 re-encoding, and handling SSE backpressure without dropping active calls.
- Fixed Pi Pet getting stuck on a running tool after a burst of large results.
- Oversized Pi events now show a shortened preview in the LAN browser instead of disappearing when the event exceeds the stream limit.
- Reduced audio resampling and IPC buffer allocation overhead during Gemini, OpenAI dictation, and Grok voice sessions.
