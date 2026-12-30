# Howaboua Google

Gemini with updates between turns that keep its prompt cache, and a model that looks at your original files.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-google-interactions-provider-beta
```

Add **Howaboua Google** under model providers in Roam. Enter a Google AI Studio API key, then select a Gemini model from this provider. Roam stores the sign-in in its Secrets vault. Existing Google and Vertex AI providers stay separate.

Gemini Helium and Gemini 4 Hydrogen, Neon and Carbon use Google Interactions. They support system updates between turns. Other AI Studio models use Pi’s standard GenerateContent API. Interactions replays the conversation with `store: false`. Server-side Google Search is off to preserve prompt caching.

## Inspect media

On an Interactions model, ask Gemini to inspect an image, recording or video. The provider sends the original file to Google, up to 16 MiB. With PCC, call `tools.view_media({path})`. Without PCC, the native tool is `howaboua__google_interactions__provider__view_media`.

The worker keeps up to eight attachments or 32 MiB in memory, whichever comes first. Replay uses references from the same conversation, not file paths. If an attachment expires or the worker restarts, ask Gemini to open the file again.

## Google AI Ultra

Roam does not include the terminal app’s Google OAuth client. Google requires a Desktop app client approved for the Ultra plan for each app. To offer **Sign in with Google AI Ultra**, open **This Pi → Howaboua Google Ultra OAuth** as the owner and save the client ID and secret. They take effect immediately. If neither is saved, Roam checks `HOWABOUA_GOOGLE_ULTRA_CLIENT_ID` and `HOWABOUA_GOOGLE_ULTRA_CLIENT_SECRET` on the server. Without both values, new sign-ins use AI Studio only.

Ultra uses Interactions for every model. Models outside the list above combine system updates instead of sending them mid-conversation. In the provider’s **Usage** tab, choose **Check Google AI Ultra usage** to see the remaining allowance, reset time and per-model usage. Only administrators can request usage. Opening the tab does not contact Google.

See [NOTICE](./NOTICE) for upstream attribution.
