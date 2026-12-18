---
"@howaboua/pi-live-voice": patch
---

- GPT Live (API) now uses 1.2 and has 38 voices. Choose its primary and alternate voices separately from Realtime. They start at Gleam and Meridian; your Realtime selections are unchanged.
- Codex Live now requests GPT-Live 1.2 through your existing Codex login. Choose from 23 voices, including 14 additions. Your existing voice settings stay in place.
- Gemini now uses `gemini-live-1` for conversations and `gemini-transcribe-live-1` for dictation.
- Turn on **Smart dictation** to clean up and format new recordings. **Custom vocabulary** helps Gemini recognise names and phrases in calls and dictation. Add one term per line to `pi-live-voice-vocabulary.txt` in the Pi agent directory. Both options start off.
