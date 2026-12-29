# Live Voice

Voice calls and dictation in Roam using OpenAI, Grok, or Gemini providers.

## Agent tools

- `howaboua__live_voice__settings__status`: Read-only inspection of effective non-secret voice settings (`provider`, `voice`, `dictationMode`, `sendOnFinish`, `recordings`, `customVocabulary`, `vocabulary`, `promptConfigured`, `contextMode`) and passive `call`/`dictation` provider sign-in readiness.
- `howaboua__live_voice__settings__transfer_call`: Moves a caller currently on an active voice call to another session or subagent when they ask.

## Configuration and boundaries

- Live Voice settings (`howaboua.live-voice.settings`) are configured by people in Settings and override from Global down to Project or session.
- Credentials and OAuth sign-ins belong to the connected `ModelProvider` things; `status` never triggers OAuth authorization or exposes secrets.

## Dictating before the first message

Select the grey microphone to choose a Global provider you manage. Setup won’t start recording. You can change the same choice in **Your settings → Preferences → Dictation in new chats**. With Feed installed, look for **Dictation in new chats and Feed**. The choice follows you across browsers. The provider uses its current sign-in, so someone else who manages it can change which account pays.

Open **New** or a project, select the microphone and finish dictating. The text goes into your draft. Review it and press **Send** to start the chat. Neither **Send on finish** nor **Dictate recordings** applies to these drafts. Changing the destination cancels dictation.

If the microphone is missing, check that the provider is signed in and that both it and Live Voice are available in the destination. If your selected provider becomes unavailable, dictation stops rather than switching accounts.

The personal setting is **Off** by default. An admin can separately enable dictation for Feed editors in Global or in a project. That approval doesn’t carry into nested projects or new chats. With your personal choice off, Feed can still use the shared provider.
