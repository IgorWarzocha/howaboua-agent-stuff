---
"@howaboua/pi-live-voice": patch
---

**BREAKING**

- Codex Live and GPT Live (API) send your request straight to Pi. The task model and task reasoning settings are gone.
- Saying goodbye no longer ends those calls. Use Stop. Realtime (API) still hangs up when you say so.
- GPT Live (API) has its own voice settings and starts with Gleam and Meridian. The voices you chose for Realtime stay with Realtime.
- Grok calls now follow `REALTIME-SYSTEM-PROMPT.md`, like OpenAI and Gemini. `GROK-REALTIME-SYSTEM-PROMPT.md` still adds Grok-only instructions.
- The voice assistant now talks about “your agent” instead of Pi. If you changed `REALTIME-SYSTEM-PROMPT.md`, see schema 6 in its changelog.

**FEATURES**

- GPT Live (API) uses 1.2 and has 38 voices. **Speech eagerness** gives you more time to finish speaking, or quicker replies.
- Codex Live uses GPT-Live 1.2 through your Codex login, with 26 voices. Your voice settings stay in place.
- **Live handoff audio** sends Astra your latest spoken turn with the transcript when a call hands Pi a task. Clips last up to five minutes and follow your recording retention. Off at first.
- Gemini uses `gemini-live-1` for calls and `gemini-transcribe-live-1` for dictation.
- **Smart dictation** cleans up and formats new recordings. **Custom vocabulary** helps Gemini with names and phrases, one per line in `pi-live-voice-vocabulary.txt` in the Pi agent directory. Both are off at first.
- OpenAI calls tell you when a context refresh is done, so you don’t have to say hello again.

**FIXES**

- `/live-voice server` works again when Pi is installed globally through npm.
- An empty request from Codex Live no longer ends the call. The voice assistant asks you to repeat it.
