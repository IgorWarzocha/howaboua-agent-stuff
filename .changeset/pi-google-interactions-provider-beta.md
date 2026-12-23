---
"@howaboua/pi-google-interactions-provider-beta": patch
---

**FEATURES**

- Gemini Helium uses Interactions on Google AI Studio, takes instructions mid-conversation and remembers video it processed.
- The tool that opens media is now called `attach_media`. With Pi Codex Conversion 6, Gemini still uses it as `view_media`. Update both together.
- It shows the photo it looked at in terminals that can display images.
- `/google-usage` shows your Google AI Ultra allowance, when it resets and what each model used.

**FIXES**

- Gemini uses the current Notes window even when the provider loads before Agent Comms.
