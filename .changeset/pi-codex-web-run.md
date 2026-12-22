---
"@howaboua/pi-codex-web-run": patch
---

- Use HTTPS provider endpoints without credentials, query strings or fragments. Web Run no longer forwards a search body across origins.
- Redact echoed credentials and cookies from search results and keep Cloudflare cookies separate by provider, account and origin.
- Clarified how to open a URL or search result and cite the source.
