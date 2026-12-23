# Pi Live Voice

Talk to Pi, or dictate into its editor. With this computer's microphone, or from your phone.

## Install

```bash
pi install npm:@howaboua/pi-live-voice
```

Run `/reload` and open `/live-voice` to choose a provider. It's part of `pi-extensions` and `pi-stuff`. Earendil's own Pi Voice uses `/voice` and can stay installed.

| Provider | Calls | Dictation |
| --- | --- | --- |
| **OpenAI** | Codex Live with your ChatGPT login. GPT Live and Realtime with an API key | ChatGPT login |
| **Grok** | xAI login or API key | Same |
| **Gemini** | Google AI Studio key | Same |

## Talk

Press **Ctrl+Alt+Space** and say what you want. Pi does the work, and the voice tells you how it's going and what came out. Ending the call stops the talking, not the work.

| Shortcut | Command | |
| --- | --- | --- |
| **Ctrl+Alt+Space** | `/live-voice local` | Start a call |
| **Ctrl+Alt+M** | `/live-voice mute` | Mute |
| **Ctrl+Alt+D** | `/live-voice dictate` | Dictate: hold, or press twice if you set it that way |
| **Ctrl+Alt+A** | | Play, remove or transcribe a recording in your draft |
| **Ctrl+Alt+G** | `/live-voice server` | Start the remote for your phone |
| | `/live-voice stop` | Stop everything |

Change the keys in `pi-live-voice.json` in Pi's agent directory. An empty one turns a shortcut off.

How the voice behaves is in `REALTIME-SYSTEM-PROMPT.md` in the same directory. Make it yours. It works for every provider.

## From your phone

`/live-voice server` prints an address. Open it on any device in your network and accept the certificate. You can talk, dictate and type there, and it stays in sync with Pi's editor. The address is meant for your own network, so don't put it on the internet.

[Pi Pet](../pet) lives on the same server.

## Send a recording to Astra

Install [Pi Codex Provider](../codex-provider) and select **GPT-6.3 Astra** through Codex. In `/live-voice`, open **Voice** and turn on **Native Audio Dictation**. You can also change it in the LAN remote. It's off by default. Other models keep using your usual speech-to-text provider.

Use `ctrl+alt+d` or the remote's dictation button. By default, finishing a recording adds an audio marker to your draft. Leave the marker intact, add any text around it and send when ready. Astra receives the recording directly, without a transcription step or a tool call.

Turn on **Send on finish** to send each recording as a separate message as soon as you finish dictating. Any existing draft stays put.

Press `ctrl+alt+a` with a clip in the editor to play it, remove it or transcribe it with OpenAI. The remote has controls beside each clip. If you switch models before sending, switch back to Astra, transcribe the clip or remove it.

The remote and Pi editor share drafts containing audio when the other editor is empty or already showing the same draft. Unrelated drafts stay separate. Recordings stay on the original host during a voice handoff.

To let Astra hear you during calls, turn on **Live handoff audio** under **Voice** before starting Codex Live or GPT Live (API). This setting is off by default and works independently of dictation. When the call sends a task to Pi, Astra gets the transcript and a recording of your latest spoken turn, up to five minutes. The clip ends no later than the handoff and excludes the assistant’s playback. If Pi can’t identify the turn or you switch away from Astra, it sends just the text.

The Pi host stores recordings in `<agentDir>/native-audio/`. Unsent clips expire after 24 hours. Submitted recordings expire after 7 days by default. Set **Keep recordings (days)** to a value from 1 to 365. Expired recordings are unavailable on replay. Cleanup runs when a session starts and when you change retention.


## Good to know

- The voice gets a summary of the conversation when a call starts. Turn it off or pick another model under **Context**.
- API calls are billed by the provider, by the minute or token. Pi only counts part of that.
- A project can choose its own provider in `.pi/pi-live-voice.json`, once you trust it.

The [reference](./docs/reference.md) has every command, voice and setting.

## Build on it

Give the voice assistant tools of its own, host a page beside the remote or start calls from elsewhere. See the [extension API guide](../../../docs/extension-apis.md#voice-and-browser-integrations), [voice tools](./docs/tools.md) and [server requests](./docs/server-requests.md).
