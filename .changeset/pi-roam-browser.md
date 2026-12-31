---
"@howaboua/pi-roam-browser": patch
---

**FEATURES**

- Upload images, WAV clips and Markdown documents from Roam. Save supported images, PCM WAV clips and text from same-origin links back to the session.
- Browser handoffs (`request_input`) now also appear in your Inbox with a shortcut to the Browser pane so you can answer from mobile or another chat.
- Agents can check passive per-machine browser readiness (Chromium, Ardia, CDP and personal-browser access) through `status` without launching a browser.
- Agents can ask you to enable personal-browser access or update Browser settings via a prefilled Inbox Make request.
- Sharing a place with Browser enabled now shows a reminder about the shared agent profile and personal browser access.
- With Guardian installed, Browser actions expose readable summaries and semantic rule presets (`browser.user`, `browser.evaluate`, `browser.upload`, `browser.navigate`, `browser.submit`).
- Browser screenshots now return a temporary `screenshot_id` handle that Imagegen and Bots can use without writing files to disk.
