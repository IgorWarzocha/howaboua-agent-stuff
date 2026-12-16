# @howaboua/pi-live-voice

## 0.1.4

- LAN voice calls use less CPU while streaming replies. Slow connections no longer lose tool completion events that could leave Pi Pet showing a running tool.
- The LAN browser shows a shortened preview of oversized Pi events instead of dropping them.
- Gemini, OpenAI dictation and Grok voice sessions use fewer temporary audio buffers.

## 0.1.3

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  - Added **Native Audio Dictation** to `/live-voice` and the LAN remote. With GPT-6.3 Astra through Pi Codex Provider, dictation can attach recordings to your draft. Other models still receive text.
  - Turn on **Send on finish** to send the recording immediately without sending your draft.
  - Play, transcribe or remove clips before sending. Slow uploads no longer cut into the time available for transcription.
  - Submitted recordings stay on the Pi host for 7 days by default. Change **Keep recordings (days)** to adjust retention.

## 0.1.2

- Improved voice session stability and cleanup across OpenAI, Grok, and Gemini providers, and updated Gemini 4 summary support.

## 0.1.1

- Initial release of Pi Live Voice, bringing realtime voice, dictation and LAN remote control together under `/live-voice`. It replaces `@howaboua/pi-gippity-control`, `@howaboua/pi-grok-realtime` and the voice features built into Pi Codex Conversion.

  - Choose OpenAI, Grok or Gemini. Gemini supports interruption, automatic or manual turn detection, language and voice settings, reconnection and spoken farewells. It uses a Google AI Studio environment key or the key saved with `/login google`.
  - Run `/live-voice server` for the shared browser app and session handoff. Existing custom browser apps keep the same SDK and routes. Extension authors can use `@howaboua/pi-live-voice/tools` for custom voice tools and the `remote-app` and `lan-service` exports for browser integrations.
  - On first use, existing global voice settings seed `pi-live-voice.json` without changing the old files. Project overrides use `.pi/pi-live-voice.json`; legacy Pi Codex Conversion voice overrides remain supported subject to project trust.
  - Choose a Pi text model for voice context and, with Codex Live and GPT Live, task rewriting. Enter `provider/modelId` to use a model outside the displayed list. Delegated work still uses Pi's active model.
  - Pi session totals include reported voice preparation, OpenAI Realtime and token-metered OpenAI transcription usage. Audio costs are not estimated, and delegated Pi turns are not counted twice.
