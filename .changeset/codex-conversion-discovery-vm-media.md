---
"@howaboua/pi-codex-conversion": minor
---

Breaking: programmatic Code Mode tools now use `discovery: "empty"` instead of `discovery: "help"` on `@howaboua/pi-codex-conversion/code-mode`; update external `adaptToolForCodeMode` callers to `discovery: "empty"`.

Hardened VM, TS, and Code execution lifecycles, shell sessions, `apply_patch` failure diagnostics, hidden exec-tool redirects, and Pi 1.9 boundaries. Added `view_media` coexistence (automatically suppressing `view_image` while `view_media` is active and restoring it on model switches), tightened `<exec_tools>` signature trust and deferred empty-call grouping, stripped unused internal metadata from nested `exec_command`/`write_stdin` return objects, and removed exit-0 shell output wrappers.
