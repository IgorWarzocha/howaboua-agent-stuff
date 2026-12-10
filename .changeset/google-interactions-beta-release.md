---
"@howaboua/pi-google-interactions-provider-beta": minor
---

- Initial public release of the Google Interactions v1beta provider for Pi on Google AI Studio (`google`) and Google AI Ultra (`google-ai-ultra`), supporting Gemini 4 Hydrogen, Neon, and Carbon.
- Keeps prompt caching warm across mid-conversation system updates without collapsing them into the first message.
- Adds `view_media` for inspecting local images, audio, and video directly in Gemini sessions, including inside Code Mode.
- Replays Google Search steps verbatim, recovers from missing thought signatures and abandoned tool rounds, and honors server-advised 429 retry delays.
