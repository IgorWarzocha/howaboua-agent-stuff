---
"@howaboua/pi-chatgpt-sites": patch
---

- Sites reuses its connection across calls in a Pi session. A failed save no longer triggers a retry that could repeat changes already applied.
