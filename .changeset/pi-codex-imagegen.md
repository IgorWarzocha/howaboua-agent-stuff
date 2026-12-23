---
"@howaboua/pi-codex-imagegen": patch
---

**BREAKING**

- A custom provider address must use HTTPS, without a login, query or fragment in it. Others stop working. Set the final address directly, because prompts and images no longer follow a redirect to another site.

**FIXES**

- Imagegen warns against asking again when an image may already have been billed.
- A Cloudflare check is no longer reported as a failed sign-in, and cookies stay separate per provider and account.
- Keys that a provider echoes back are removed from error messages.
