---
"@howaboua/pi-roam-disca": patch
---

**FIXES**

- Disca loads in Roam again: the bundled card renderer no longer hands createRequire an empty file URL, which failed the whole plugin.
