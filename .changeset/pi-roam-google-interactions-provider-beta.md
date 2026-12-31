---
"@howaboua/pi-roam-google-interactions-provider-beta": patch
---

**FEATURES**

- Gemini can inspect a Roam Image Thing directly with `view_media`, without exporting it to a file.
- Configure Google AI Ultra OAuth credentials in **Settings → This Pi** (stored in Roam’s Secrets vault) instead of environment variables, while keeping existing environment variables working as a fallback.
- Agents can inspect non-secret Google provider readiness and Ultra usage status without triggering sign-in prompts.
- Sharing a Google provider or a place using one now shows a reminder about shared account access and quota.
- Gemini Interactions models now hear Live Voice recordings and `@`-mentioned Audio Things directly.
- `view_media` calls now show a dedicated summary card in chat.
