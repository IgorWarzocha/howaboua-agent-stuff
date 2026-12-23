# @howaboua/pi-google-interactions-provider-beta

## 0.1.3

**FEATURES**

- Gemini Helium uses Interactions on Google AI Studio, takes instructions mid-conversation and remembers video it processed.
- The tool that opens media is now called `attach_media`. With Pi Codex Conversion 6, Gemini still uses it as `view_media`. Update both together.
- It shows the photo it looked at in terminals that can display images.
- `/google-usage` shows your Google AI Ultra allowance, when it resets and what each model used.

**FIXES**

- Gemini uses the current Notes window even when the provider loads before Agent Comms.

## 0.1.2

- Turns use less CPU when the session’s developer messages haven’t changed.

## 0.1.1

- The npm package now ships minified JavaScript to reduce download size.

  - Fixed duplicate developer messages after interrupted Gemini turns. Pi now warns when it cannot confirm delivery.

## 0.1.0

- Initial public release of the Google Interactions v1beta provider for Pi on Google AI Studio (`google`) and Google AI Ultra (`google-ai-ultra`), supporting Gemini 4 Hydrogen, Neon, and Carbon.
- Keeps prompt caching warm across mid-conversation system updates without collapsing them into the first message.
- Adds `view_media` for inspecting local images, audio, and video directly in Gemini sessions, including inside Code Mode.
- Replays Google Search steps verbatim, recovers from missing thought signatures and abandoned tool rounds, and honors server-advised 429 retry delays.

- Disabled automatic server-side Google Search grounding on Google AI Studio (`google`) Interactions requests so Gemini 4 implicit prompt caching stays warm across user turns.
