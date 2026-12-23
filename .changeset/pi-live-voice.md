---
"@howaboua/pi-live-voice": patch
---

- Codex Live and GPT Live (API) now send requests and both speakers’ transcripts straight to Pi. The task model and reasoning settings are removed. Use Stop to end these calls; a spoken goodbye no longer closes them. Startup summaries and Realtime (API) hang-up controls are unchanged.
- GPT Live (API) now uses 1.2 and has 38 voices. Choose its primary and alternate voices separately from Realtime. They start at Gleam and Meridian; your Realtime selections are unchanged.
- Adjust **Speech eagerness** on GPT Live (API) to give yourself more time to finish speaking or get earlier replies.
- Codex Live now requests GPT-Live 1.2 through your existing Codex login. Choose from all 26 Codex voices, including 17 additions. Your existing voice settings stay in place.
- Turn on **Live handoff audio** to send Astra your latest spoken turn alongside the transcript when Codex Live or GPT Live (API) hands a task to Pi. Clips are limited to five minutes and follow your recording retention setting. Off by default.
- Gemini now uses `gemini-live-1` for conversations and `gemini-transcribe-live-1` for dictation.
- Turn on **Smart dictation** to clean up and format new recordings. **Custom vocabulary** helps Gemini recognise names and phrases in calls and dictation. Add one term per line to `pi-live-voice-vocabulary.txt` in the Pi agent directory. Both options start off.
- OpenAI voice calls now announce when a context refresh finishes so you don’t have to say hello again.
- Grok calls now use your main voice prompt, `REALTIME-SYSTEM-PROMPT.md`, like OpenAI and Gemini. `GROK-REALTIME-SYSTEM-PROMPT.md` still adds Grok-only instructions.
- `/live-voice server` works again when Pi is installed globally through npm.
- The voice assistant is now told about “your agent” instead of Pi, so it is less likely to mention Pi to you. If you customised `REALTIME-SYSTEM-PROMPT.md`, see schema 6 in its changelog.
- An empty request from Codex Live no longer ends the call. The voice assistant asks you to repeat it.
