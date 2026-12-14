---
"@howaboua/pi-codex-conversion": patch
---

- Fixed a startup failure in extensions such as Browser and Sandbox when they load the Code Mode adapter outside Pi’s module loader. The npm package now ships minified JavaScript.
- Code Mode now saves previews of large nested tool calls to reduce session file size. Live tools still receive the full results, and the output of `exec` and `wait` is unchanged.
