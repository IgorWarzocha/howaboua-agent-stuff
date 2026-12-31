---
"@howaboua/pi-roam-ask": patch
---

**FEATURES**

- Agents can inspect active Ask settings (`enabled`, `/grill`, `/fold`) and propose changes through Roam’s prefilled Make request form.
- `/grill` now saves and opens its plan as a Roam Document when available so you can comment inline, falling back to `docs/<short-name>.md` otherwise.

**CHANGES**

- Agents now see that Inbox questions pause the conversation by default and when they can keep working while you decide.
- Examples show the arguments to pass to Ask without assuming a particular tool name.
