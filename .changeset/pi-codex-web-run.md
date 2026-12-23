---
"@howaboua/pi-codex-web-run": patch
---

**BREAKING**

- A custom provider address must use HTTPS, without a login, query or fragment in it. Others stop working. Searches no longer follow a redirect to another site.

**FIXES**

- Keys and cookies that a provider echoes back are removed from results, and cookies stay separate per provider and account.
- The agent gets clearer instructions for opening results and citing sources.
