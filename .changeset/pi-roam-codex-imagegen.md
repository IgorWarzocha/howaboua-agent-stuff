---
"@howaboua/pi-roam-codex-imagegen": patch
---

**FEATURES**

- Agents can inspect active Imagegen settings, supported formats and provider readiness (`status`), and propose route or setting changes via a prefilled Make request.
- Image edits and exports now accept Grok images and recent Browser screenshots directly by ID, not only Imagegen images.

**FIXES**

- Sign-in errors explain how to connect a compatible account or switch to the OpenAI API.
- The tool list now tells the agent it can create and edit images, not just where they’re stored.
- Image requests through ChatGPT now report the supported Codex version instead of `0.0.0`.
