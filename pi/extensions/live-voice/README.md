# `@howaboua/pi-live-voice`

Talk to Pi or dictate into its editor using **OpenAI**, **Grok**, or **Gemini**. With GPT-6.3 Astra, you can also send the recording itself. Use a local microphone or open the LAN remote in a browser.

## Installation

```bash
pi install npm:@howaboua/pi-live-voice
```

Then run `/reload` inside Pi and open `/live-voice`. Earendil's Pi Voice uses its own `/voice` command and can stay installed. Only the selected provider loads when you start voice or dictation, so starting the LAN server alone for `pi-pet` or draft editing adds no voice-provider startup overhead.

## Commands

| Command                                                                  | Action                                                                                       |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `/live-voice`                                                            | Open the tabbed settings TUI modal (`Voice`, `Context`, `LAN / Tools`, `Shortcuts`, `Help`)  |
| `/live-voice provider [openai\|grok\|gemini]`                            | Show or switch the active voice provider                                                     |
| `/live-voice local` (alias: `realtime`)                                  | Start a local microphone/speaker voice call                                                  |
| `/live-voice dictate` (alias: `dictation`)                               | Start or finish dictation into the draft as text or an audio clip                            |
| `/live-voice cancel`                                                     | Discard active dictation                                                                     |
| `/live-voice mute`                                                       | Toggle microphone mute during an active call                                                 |
| `/live-voice stop`                                                       | Stop active voice call, dictation, and LAN browser server                                    |
| `/live-voice server`                                                     | Toggle the session-owned unified LAN HTTPS browser control server                            |
| `/live-voice server ensure [UUID] [openai\|grok\|gemini]`                | Ensure the unified LAN server is running (writes private JSON receipt when UUID is supplied) |
| `/live-voice server status [UUID] [openai\|grok\|gemini]`                | Report LAN server status without starting it or loading any provider                         |
| `/live-voice server connect <route> <UUID> [url] [openai\|grok\|gemini]` | Ensure server and start browser voice via `@howaboua/pi-browser`                             |
| `/live-voice setup`                                                      | Launch the audio setup helper turn (OpenAI provider)                                         |
| `/live-voice create`                                                     | Build a custom static LAN web app against `/api/discovery`                                   |

## Default Shortcuts

Configured in `<agentDir>/pi-live-voice.json` (run `/reload` after changing):

- **Voice call**: `ctrl+alt+space`
- **Dictation**: `ctrl+alt+d` (`push` hold-to-talk or `toggle`)
- **Manage draft audio**: `ctrl+alt+a`
- **Mute**: `ctrl+alt+m`
- **LAN server**: `ctrl+alt+g`

Set any shortcut to `""` to disable it.

## Send a recording to Astra

Install [Pi Codex Provider](../codex-provider) and select **GPT-6.3 Astra** through Codex. In `/live-voice`, open **Voice** and turn on **Native Audio Dictation**. You can also change it in the LAN remote. It's off by default. Other models keep using your usual speech-to-text provider.

Use `ctrl+alt+d` or the remote's dictation button. By default, finishing a recording adds an audio marker to your draft. Leave the marker intact, add any text around it and send when ready. Astra receives the recording directly, without a transcription step or a tool call.

Turn on **Send on finish** to send each recording as a separate message as soon as you finish dictating. Any existing draft stays put.

Press `ctrl+alt+a` with a clip in the editor to play it, remove it or transcribe it with OpenAI. The remote has controls beside each clip. If you switch models before sending, switch back to Astra, transcribe the clip or remove it.

The remote and Pi editor share drafts containing audio when the other editor is empty or already showing the same draft. Unrelated drafts stay separate. Recordings stay on the original host during a voice handoff.

To let Astra hear you during calls, turn on **Live handoff audio** under **Voice** before starting Codex Live or GPT Live (API). This setting is off by default and works independently of dictation. When the call sends a task to Pi, Astra gets the transcript and a recording of your latest spoken turn, up to five minutes. The clip ends no later than the handoff and excludes the assistant’s playback. If Pi can’t identify the turn or you switch away from Astra, it sends just the text.

The Pi host stores recordings in `<agentDir>/native-audio/`. Unsent clips expire after 24 hours. Submitted recordings expire after 7 days by default. Set **Keep recordings (days)** to a value from 1 to 365. Expired recordings are unavailable on replay. Cleanup runs when a session starts and when you change retention.

## Unified LAN Browser Remote

All providers share one session-owned HTTPS/WSS server (`lan.port`, default `43120`, TLS certificate cached in `<agentDir>/lan-voice/`):

- Bundled PWA UI with voice/dictation controls, live dictation partial preview, cancel dictation, browser-local **Silence speaker**, paused-audio **Resume audio**, quiet-mic indicator, synced multi-client draft composer, and in-browser provider/settings switching (`GET`/`POST /api/settings`).
- Custom static web app hosting (`lan.customWebApp` / `lan.customWebAppPath`, `/live-voice create`), `GippityRemote` browser SDK (`/_gippity/client.js`), `/api/discovery`, SSE `/api/events`, Pi/Context JSON-RPC (`/api/rpc`), and companion extension mini-apps (`/_gippity/apps/<id>/`, used by `@howaboua/pi-pet`).

## Providers

### OpenAI (`provider: "openai"`)

- **Codex Live**: Choose from all 26 Codex voices with `gpt-live-1.2-codex` via `openai-codex` OAuth. The saved `codex-live-1.1` setting stays valid.
- **GPT Live (API)**: The saved `api-live-1.1` selection now requests `gpt-live-1.2`. Choose from [38 voices](https://developers.openai.com/api/docs/guides/live-conversations#voice-options). `liveVoice` and `liveAlternateVoice` default to `gleam` and `meridian`.
- **Speech eagerness (GPT Live API)**: Choose `low` to wait longer through pauses, `medium` (default), or `high` to reply sooner. Changes apply on the next call.
- **Realtime (API)**: `realtime-2.1` and `realtime-2.1-mini` keep their own voice settings. Both API families use the configured `apiProvider` (default `openai`).
- **Dictation**: OpenAI Realtime transcription (`gpt-4o-mini-transcribe`) via `openai-codex` OAuth.
- **System prompt**: `<agentDir>/REALTIME-SYSTEM-PROMPT.md` + optional `<cwd>/.pi/REALTIME-SYSTEM-PROMPT.md`.
- **Handoff transport**: `webrtc`.

Codex Live and GPT Live (API) send the request and both sides of the conversation directly to Pi, without a separate model rewriting the task. Use Stop to end these calls. Realtime (API) still supports spoken hang-up through `end_call`. The startup context summary is independent of task delivery.

Calls are audio-only. See the [live video investigation](docs/live-video-investigation.md) for the Codex OAuth test and proposed API comparison.

### Grok (`provider: "grok"`)

- **Access**: Pi's active `xai` OAuth login or API key (`access: "oauth" | "api_key"`).
- **Models & Voices**: `grok-voice-latest`, `grok-voice-think-fast-2.0`, 28 preset voices + custom IDs, alternate voice for handoff, speech speed, quiet-mode follow-up (`silenceSeconds`), language, reasoning (`high`/`none`), and optional xAI native web search.
- **Dictation**: Streaming xAI STT (`wss://api.x.ai/v1/stt`) with live partial preview widget and `/live-voice cancel`.
- **System prompt**: `<agentDir>/REALTIME-SYSTEM-PROMPT.md`, shared by all providers. Add Grok-only instructions in `<agentDir>/GROK-REALTIME-SYSTEM-PROMPT.md` or `<cwd>/.pi/GROK-REALTIME-SYSTEM-PROMPT.md`.
- **Handoff transport**: `pcm24`.

### Gemini (`provider: "gemini"`)

Save a [Google AI Studio API key](https://aistudio.google.com/app/apikey) in Pi with `/login google`, then run `/live-voice provider gemini`. On the Pi host, `GOOGLE_API_KEY` takes precedence over `GEMINI_API_KEY`, and either overrides the saved key. Google OAuth and Vertex AI credentials are not supported. Browser clients use the Pi host's connection and never receive the key.

- **Conversation**: `gemini-live-1`, with Pi task delegation and custom voice tools. The Context tab lets you choose any Pi text model for the startup summary or turn it off.
- **Voice**: Listen to presets in [Google AI Studio](https://aistudio.google.com/live?model=gemini-live-1), then paste the preset's [voice ID](https://aistudio.google.com/api-reference/voices) into **Preset voice ID**. Leave it blank for Google's default. For a language or accent, paste a [BCP-47 code](https://aistudio.google.com/docs/live-api/capabilities#supported-languages) such as `pt-BR`, or leave it blank for automatic selection.
- **Turn taking**: Set thinking level, interruption, turn coverage, and automatic detection sensitivity and timing for the next call. In manual mode, unmute to speak and mute to submit the turn.
- **Dictation**: `gemini-transcribe-live-1`. Preview appears as you speak. Finish inserts finalized text into the draft without sending it.
- **Smart dictation** (off by default): Gemini removes filler words and formats the current recording. The live preview can differ from the final text. Pi appends the result without sending your existing draft to Google.
- **Custom vocabulary** (off by default): Put one term or phrase per line in `pi-live-voice-vocabulary.txt` beside the Pi host’s global `pi-live-voice.json` (normally `~/.pi/agent/`). Enable the switch to send those terms to Google at the start of each Gemini call or dictation. Blank lines and exact duplicates are ignored. An unreadable file or more than 1,000 distinct terms stops startup. Project settings cannot enable this switch.
- **Audio**: Local calls and dictation use the default system devices. The LAN browser uses its own devices.
- **Handoff**: Grok and Gemini share the `pcm24` transport. The microphone and speaker stay on the source device. A PCM handoff uses Gemini in the destination Pi session if Gemini is selected there, otherwise Grok.
- **Call continuity**: Pi reconnects when Google rotates a Live connection. If Google cannot resume the session, Pi starts a new connection with recent context. Pi warns when recent speech or updates may have been missed, without replaying them. Dictation does not reconnect.

## Pi session usage

Pi includes usage reported by voice context summaries. OpenAI Realtime also adds token counts from `response.done` and token-metered transcription completions, with no cost estimate. Duration-based usage and other providers' live audio usage are not included. Work delegated to Pi is counted by Pi as usual.

## Configuration & Migration

- **Global config**: `<agentDir>/pi-live-voice.json`, storing `provider`, `shortcuts`, `lan`, `context`, `nativeAudio`, `openai`, `grok`, and `gemini`. Native Audio Dictation, Send on finish and recording retention apply across projects.
- **First-run seeding**: When `pi-live-voice.json` is absent, existing settings from `pi-gippity-control.json`, `pi-codex-conversion.json` (`voice`), and `grok-realtime.json` are read non-destructively and saved on your first change. Legacy files are left untouched.
- **Per-project overrides**: In trusted projects, `<cwd>/.pi/pi-live-voice.json` overrides `provider`, `lan`, and provider settings (falling back to the legacy `voice` section in `<cwd>/.pi/pi-codex-conversion.json` when absent). Shortcuts and custom helper paths stay global.

If you ran an earlier source checkout that used `pi-voice.json`, copy it to `pi-live-voice.json` in the same directory before opening settings. Pi Live Voice does not touch Earendil's `pi-voice.json`.

## Public Extension APIs

- `@howaboua/pi-live-voice/tools`: `registerVoiceTool(pi, def)` (plus `registerGrokTool` and `registerGippityVoiceTool` aliases) for local voice tools built with `@earendil-works/pi-schema`. See [docs/tools.md](./docs/tools.md).
- `@howaboua/pi-live-voice/realtime-voice`: `reportRealtimeVoicePrompt`, `parseRealtimeVoicePrompt`, `REALTIME_VOICE_PROMPT_CHANNEL`, `MAX_REALTIME_VOICE_PROMPT_BYTES`.
- `@howaboua/pi-live-voice/remote-app`: `registerVoiceRemoteApp` (alias `registerGippityRemoteApp`) for hosting companion browser mini-apps on the LAN server.
- `@howaboua/pi-live-voice/lan-service`: `ensureVoiceLan` (alias `ensureGippityLan`) to ensure the unified LAN server is running for companion extensions.
- `@howaboua/pi-live-voice/host-settings`: Bundled Node API (`dist/host-settings.js`) for reading and patching global voice settings outside Pi.

See [docs/server-requests.md](./docs/server-requests.md) for machine-readable `/live-voice server` receipts and external launcher integration.
