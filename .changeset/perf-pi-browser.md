---
"@howaboua/pi-browser": patch
---

- Reduced per-action browser latency by throttling artifact cleanup, caching tab target state, multiplexing CDP tab sessions over one WebSocket, reusing resolved element handles across click/fill/type steps, and enabling SSH connection reuse for remote routes.
