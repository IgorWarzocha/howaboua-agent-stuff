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

In the **Voice system prompt** tab, edit the full prompt for the selected provider. **Restore default** loads the current template into the editor. Choose **Save** to use it. The editor shows the template’s schema version and warns when a saved prompt uses an older version. Existing extra instructions appear after the default text.

## Speak to Pi

Select the waveform beside Send or press **Ctrl+Alt+Space**. The call stays connected when you switch panes. Call controls appear in the bottom row of the sidebar. On a phone, open the sidebar to reach them. Spoken requests stay in the conversation where you started the call. If Pi is busy, it receives your request at its next step.

By default, a text model summarises the conversation for the voice provider before you connect. Codex Live and OpenAI Realtime default to the Codex summary model. Other calls default to the current Pi model. Choose a different **Context summary model** and **Context summary reasoning** to change this. Summary requests can incur provider charges. During a call, voice also receives new text input and Pi’s public progress updates. With **Speak reasoning summaries** on, the voice assistant can give short progress updates from provider summaries when Pi uses tools. Turn it off to keep those summaries out of the call. Set **Context summary model** to **Off** to skip both the startup summary and live updates.

When you ask Pi to do work, the voice assistant can send a task as you to this conversation and speak the answer. Ending the call stops audio, not work Pi has already accepted.

Use **Ctrl+Alt+M** to mute or unmute. With Gemini’s manual activity detection, unmute to speak and mute to submit your turn. **Silence speaker** stops playback without muting the microphone. Use **End call** to hang up.

## Dictate a draft

Select the microphone, speak, then select the checkmark to finish. Or hold **Ctrl+Alt+D** and release it to finish. Switch to **Press to start and stop** in Live Voice settings to use the shortcut as a toggle. Roam’s keyboard shortcut settings let you change the keys.

Finishing inserts text without sending the draft. **Cancel** discards the recording. Dictation does not share conversation history or the existing draft. With Gemini you can enable **Smart dictation** for cleanup or add a custom vocabulary for names and phrases.

The browser replaces the terminal extension’s audio helpers and LAN remote. Roam uses text drafts, not native recording attachments.
