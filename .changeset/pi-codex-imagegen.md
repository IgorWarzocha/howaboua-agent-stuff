---
"@howaboua/pi-codex-imagegen": patch
---

- Custom provider URLs must use HTTPS without credentials, query strings or fragments. Set the final endpoint directly. Imagegen won’t resend prompts or images to another origin on redirect.
- Distinguish Cloudflare challenges from sign-in failures, redact echoed credentials in API errors and reject malformed image metadata before saving files.
- Keep Cloudflare cookies separate by provider, account and origin.
- Shortened image generation and editing instructions, including when to preserve transparency and which images to reuse.
- If a generation request may have been billed, Imagegen warns against repeating it after a connection or output failure.
