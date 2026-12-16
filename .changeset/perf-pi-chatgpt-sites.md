---
"@howaboua/pi-chatgpt-sites": patch
---

- Reused the initialized Sites session and tool catalog across calls within a Pi session instead of repeating the full handshake on every tool call.
