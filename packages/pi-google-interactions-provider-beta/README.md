# Pi Google Interactions Provider (Beta)

Use Gemini Interactions models on Google AI Studio (`google`) and the Google AI Ultra plan (`google-ai-ultra`) with native mid-conversation system updates (`system_input`), `view_media`, and verbatim search-step replay.

From the monorepo root, using Pi’s saved Google API key (`GEMINI_API_KEY`) or `/login google-ai-ultra`:

```sh
bun run --cwd packages/pi-google-interactions-provider-beta build
./node_modules/.bin/pi -e ./packages/pi-google-interactions-provider-beta/dist/index.js \
  --model google-ai-ultra/gemini-4-hydrogen
```

Select models under Pi’s usual `google` or `google-ai-ultra` providers. Pi still owns the live catalogs and credentials (including Google AI Ultra PKCE + DPoP OAuth). On `google`, Hydrogen, Neon and Carbon use `/interactions`; other Google models and custom endpoints keep using Pi’s normal API. On `google-ai-ultra`, Interactions models use `/interactions:createPerUserQuota` with Pi’s quota/allowance error classification (mid-conversation `system_input` is enabled for Gemini 4 Hydrogen, Neon and Carbon; other Ultra models such as `gemini-3.5-flash-lite` collapse system updates per Google’s API). Vertex AI is unchanged.

Requires Pi 1.9 or newer. Interactions requests replay the active transcript with `store: false`.

## View media

On an Interactions model, ask Gemini to inspect a local image, audio recording or video. `view_media` sends the original file to Google in the tool result. It takes one path and accepts files up to 16 MiB. With Pi Codex Conversion active, `tools.view_media` replaces `view_image` in Code Mode while that model is selected.

Media bytes stay in a bounded session cache rather than Pi's session log. Gemini can refer back to retained media. If a file is evicted or the session reloads, ask it to open the file again.

## Google Search

On Google AI Studio (`google`), Gemini can search Google when it needs to on Interactions requests. Sources and Google Search Suggestions appear above the interactive editor. Links are not saved in chat history, while server-side search steps replay verbatim for the same model. Google AI Ultra (`google-ai-ultra`) omits server-side Google Search because Google’s per-user quota endpoint does not support it.

[Google bills for executed searches](https://aistudio.google.com/docs/google-search#pricing). Offering Search can add input tokens even when Gemini doesn't search. Google [retains grounding data for 30 days](https://aistudio.google.com/docs/terms#grounding-with-google-search), even with `store: false`.

## SDK callers

Interactions requests with an explicit `none` or `any` tool choice omit Google Search.

Explicit Google `thinking` options use GenerateContent, including on Hydrogen, Neon and Carbon. Pi 1.8 sends both full-stream and simple-stream calls through the same extension hook. On the GenerateContent route, a raw SDK call that omits thinking options gets Pi’s simple-stream thinking default rather than Google’s server default. Ordinary Pi chat already uses the simple-stream path.

See [NOTICE](NOTICE) for upstream attribution.
