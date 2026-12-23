---
"@howaboua/pi-roam-codex-web-run": patch
---

- In PCC Code and Notebook, call `tools.web__run` instead of `tools.web_run`. The tool is available without a discovery call.
- Search the web and images through Codex. Open results, follow links and find text using references from the conversation.
- Choose the **Search model** in settings.
- Keep Cloudflare cookies separate by account and remove echoed credentials from search results.
- **Override here** starts from the settings that already apply, so nothing changes until you change it.
