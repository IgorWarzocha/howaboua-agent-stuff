# Pi Google Interactions Provider (Beta)

Use Gemini Interactions models on Google AI Studio (`google`) and the Google AI Ultra plan (`google-ai-ultra`) with native mid-conversation system updates (`system_input`), `view_media`, and verbatim search-step replay.

## Install

```sh
pi install npm:@howaboua/pi-google-interactions-provider-beta
pi --model google-ai-ultra/gemini-4-hydrogen
```

Requires the latest Pi release and either a saved Google API key (`GEMINI_API_KEY`) or `/login google-ai-ultra`.

Select models under Pi’s usual `google` or `google-ai-ultra` providers. Pi still owns the live catalogs and credentials (including Google AI Ultra PKCE + DPoP OAuth). On `google`, Hydrogen, Neon and Carbon use `/interactions`; other Google models and custom endpoints keep using Pi’s normal API. On `google-ai-ultra`, Interactions models use `/interactions:createPerUserQuota` with Pi’s quota/allowance error classification (mid-conversation `system_input` is enabled for Gemini 4 Hydrogen, Neon and Carbon; other Ultra models such as `gemini-3.5-flash-lite` collapse system updates per Google’s API). Vertex AI is unchanged. Interactions requests replay the active transcript with `store: false`.

## View media

On an Interactions model, ask Gemini to inspect a local image, audio recording or video. `view_media` sends the original file to Google in the tool result. It takes one path and accepts files up to 16 MiB. With Pi Codex Conversion active, `tools.view_media` replaces `view_image` in Code Mode while that model is selected.

Media bytes stay in a bounded session cache rather than Pi's session log. Gemini can refer back to retained media. If a file is evicted or the session reloads, ask it to open the file again.

## Google Search

Server-side Google Search grounding is currently disabled on both `google` and `google-ai-ultra`. Google's API injects dynamic time/location context before the latest user turn whenever `google_search` is enabled (with no setting to keep it static), which invalidates Gemini 4 implicit prompt caching on every user turn. Existing search steps in saved transcripts still replay verbatim for the same model.

## SDK callers

Interactions requests with an explicit `none` or `any` tool choice omit Google Search.

Explicit Google `thinking` options use GenerateContent, including on Hydrogen, Neon and Carbon. Pi sends both full-stream and simple-stream calls through the same extension hook. On the GenerateContent route, a raw SDK call that omits thinking options gets Pi’s simple-stream thinking default rather than Google’s server default. Ordinary Pi chat already uses the simple-stream path.

See [NOTICE](NOTICE) for upstream attribution.
