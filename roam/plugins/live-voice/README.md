# Live Voice

Talk to Pi or dictate text into the Roam composer. Open Roam over HTTPS or on localhost and allow microphone access when your browser asks.

~~~sh
pi-roam plugin install npm:@howaboua/pi-roam-live-voice
~~~

Open **Settings → Global → Live Voice** to choose a provider, set the **Voice system prompt** and configure conversation summaries. Changes apply to everyone using these settings on their next call or dictation. If you used the earlier personal preferences, re-enter any custom settings here.

| Provider | Calls | Dictation |
| --- | --- | --- |
| OpenAI | Codex Live uses your Codex login. GPT Live and Realtime use an OpenAI API key and bill separately. | Codex login, even when calls use an API key |
| Grok | xAI OAuth or an xAI API key | Same as calls |
| Gemini | Google AI Studio API key | Same as calls |

The session’s agent needs permission to use a matching provider in Roam. Use a standard sign-in without endpoint overrides. The worker handles authorization. Your browser connects directly to OpenAI for call audio over WebRTC. Other audio passes through the session worker.

The **Voice system prompt** tab sets who the voice assistant is and how it talks. One prompt covers every provider. Each provider’s call rules are added for you. **Restore default** loads the current template into the editor. Choose **Save** to use it. The editor tells you when the default has changed since you saved.

## Speak to Pi

Select the waveform beside Send or press **Ctrl+Alt+Space**. The call stays connected when you switch panes. A small window follows you around Roam with the chat’s name and the call controls. It starts in the top left of the chat, and you can drag it anywhere. In a Chromium browser over HTTPS or localhost, you can also pop it out into its own window. Closing either window ends the call. **Back to Roam** brings a popped-out call back. Spoken requests stay in the conversation where you started the call. If Pi is busy, it receives your request at its next step.

By default, a text model summarises the conversation for the voice provider before you connect. Codex Live and OpenAI Realtime default to the Codex summary model. Other calls default to the current Pi model. Choose a different **Context summary model** and **Context summary reasoning** to change this. Summary requests can incur provider charges. During a call, voice also receives new text input, Pi’s progress and its answers. With **Speak reasoning summaries** on, the voice assistant can give short progress updates from provider summaries when Pi uses tools. Turn it off to keep those summaries out of the call. If Pi compacts or starts a fresh context during a call, voice gets a new summary. Turn off **Refresh after compaction** to skip it. Set **Context summary model** to **Off** to skip summaries and live updates.

Voice also follows the subagents Pi starts. It tells you when one finishes or fails, and passes on messages they send to Pi. Their progress stays in the background, so you can ask what a subagent is doing.

When you ask Pi to do work, the voice assistant can send a task as you to this conversation and speak the answer. Ending the call stops audio, not work Pi has already accepted.

What you and the voice assistant say appears in the conversation. With OpenAI, Pi also receives anything you said without asking for work. Later calls include it in their summary.

### Move the call to another agent

Ask to be passed to another session, a project’s session or a subagent. Pi moves your call there and leaves a note about what you need. The page opens that conversation, and a different voice greets you. Ask to go back the same way. You can only move to sessions you can open yourself. If the move fails, your call stays where it was.

Use **Ctrl+Alt+M** to mute or unmute. With Gemini’s manual activity detection, unmute to speak and mute to submit your turn. **Silence speaker** stops playback without muting the microphone. Use **End call** to hang up.

## Dictate a draft

Select the microphone, speak, then select the checkmark to finish. Or hold **Ctrl+Alt+D** and release it to finish. Switch to **Press to start and stop** in Live Voice settings to use the shortcut as a toggle. Roam’s keyboard shortcut settings let you change the keys.

Finishing inserts text without sending the draft. **Cancel** discards the recording. Dictation does not share conversation history or the existing draft. With Gemini you can enable **Smart dictation** for cleanup or add a custom vocabulary for names and phrases.

The browser replaces the terminal extension’s audio helpers and LAN remote. Turn on **Dictate recordings** to let GPT-6.3 Astra hear you instead of reading a transcript. It needs [Howaboua Codex](../codex-provider). Dictation then adds a recording to your draft, with any text you type around it. Other models still get text. Recordings stay with the session and expire after 7 days unless you change **Keep recordings (days)**. Calls don’t send your voice to Astra.

## Add voice tools

A plugin can give the voice assistant functions it runs itself, without asking Pi. They work on OpenAI Realtime, Grok and Gemini calls. Codex Live and GPT Live don’t take functions.

~~~ts
import { voiceTool, VoiceTools } from "@howaboua/pi-roam-live-voice/contract";

contribute(host, myPlugin.id("voice-tools"), (part) => {
	part.contribute(VoiceTools, [
		voiceTool({
			name: "clock",
			description: "The time in a zone, such as Europe/London",
			parameters: obj({ zone: str() }),
			execute: ({ zone }) =>
				new Date().toLocaleTimeString("en-GB", { timeZone: zone }),
		}),
	]);
});
~~~

`execute` also gets the session, conversation, person and a `signal` that ends with the call. Set `providers` to offer a tool on some providers only. Changes apply to the next call.
