---
"@howaboua/pi-codex-conversion": minor
---

- **Breaking**: Extension authors using `@howaboua/pi-codex-conversion/code-mode` must switch `discovery: "help"` to `discovery: "empty"`. All bundled Howaboua extensions are updated in this release.
- Suppressed `view_image` automatically while `view_media` is active (for example on Gemini Interactions models) and restored it when switching back to other models.
- Tightened Code Mode startup and deferred tool prompts so agents call documented tools directly instead of re-checking tool metadata, and separated empty-call tools from schema-backed deferred tools.
- Removed redundant internal metadata and exit-0 wrappers from shell tool results to save context tokens.
- Added shell-specific quoting and syntax guidance for zsh, POSIX shells, fish, PowerShell, and cmd.
- Hardened VM Code, TS Notebook, shell sessions, `apply_patch` failure messages, and Pi 1.9 compatibility.
