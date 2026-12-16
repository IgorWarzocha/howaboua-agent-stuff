---
"@howaboua/pi-sandbox": patch
---

- Reduced guest command launch and polling overhead by writing the worker script once per VM boot, removing nested shell/Python wrappers for housekeeping, and using backed-off status checks with delta output reads.
