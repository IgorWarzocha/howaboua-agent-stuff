# Dictate a draft or call Pi

Dictate a change of plan, check the names and dates, then send it to Pi. If you'd rather talk through the options, start a Live Voice call in the same conversation. Pi can work on your request while you talk.

## Connect a voice provider

In Roam, ask the owner to install [Live Voice for Roam](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/live-voice):

```sh
pi-roam plugin install npm:@howaboua/pi-roam-live-voice
```

Open Roam over HTTPS or on `localhost`. Allow microphone access when your browser asks. Choose your provider in **Settings → Global → Live Voice**. The session's agent needs permission to use the matching [sign-in](models.html). Changes here affect everyone using these settings on their next call or dictation.

For [terminal Pi](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/live-voice), install the extension:

```sh
pi install npm:@howaboua/pi-live-voice
```

In Pi, run these commands one at a time to reload extensions and choose a provider:

```text
/reload
/live-voice
```

**Codex Live** and OpenAI dictation both use a Codex login. In terminal Pi, **Sign in with ChatGPT** alone won't work. Choose the legacy OpenAI Codex login:

```text
/login openai-codex
```

On your first local OpenAI call or dictation, Pi may ask which microphone and speakers to use. Choose the system defaults if you switch headsets often. Once Pi saves your choices, try again.

GPT Live and Realtime calls use a separately billed OpenAI API key. You still need the Codex login for OpenAI dictation. For both calls and dictation, Grok accepts an xAI login or API key, and Gemini needs a Google AI Studio key.

## Check a message before sending it

With the released version of Live Voice for Roam, open an existing chat first. The [development version](package-pi-roam-live-voice-dev.html) also lets you dictate the first message in a new chat. Choose a provider under **Your settings → Preferences** for that first message.

Hold **Ctrl+Alt+D**, say the following and release the keys:

> Draft a message to the choir about moving rehearsal to Thursday at six. Ask who can still make it. Don't send it to anyone.

By default, the words appear in your draft. Correct any mistakes before sending it to Pi. In Roam you can also select the microphone, speak and select the checkmark. Choose **Cancel** to discard the recording.

## Talk through a change

By default, the voice provider gets a summary of the conversation when you call. In Roam, set **Context summary model** to **Off** to skip summaries and live updates. What you say on the call still appears in the conversation. Terminal Pi has summary settings under **Context**.

Press **Ctrl+Alt+Space** to start a call. In Roam you can also select the waveform beside Send. When the window says **On call**, ask:

> If half the choir can't do Thursday, what should I ask them before choosing another date?

Press **Ctrl+Alt+M** to mute your microphone. **Silence speaker** in Roam only stops playback. Choose **End call** to hang up. In terminal Pi, this command also stops dictation and the phone remote:

```text
/live-voice stop
```

Hanging up leaves accepted work running. If the call drops, check the conversation before repeating a request.

## Use your phone with terminal Pi

![The terminal remote's Send on finish switch applies only to Native Audio Dictation for GPT-6.3 Astra.](images/voice-settings.webp)

The remote has no login. Anyone who can reach it can read your draft, send messages to Pi and change voice settings. Keep it off the public internet. On a local network where you trust everyone with that access, run:

```text
/live-voice server
```

Pi prints a web address. Open it on your phone and check the address before accepting the certificate. You can dictate on the phone and edit the draft at your keyboard. Run `/live-voice stop` when you're done.

![The phone remote lets you switch between Voice and Dictate.](images/voice-mobile.webp)
