---
"@howaboua/pi-codex-conversion": patch
---

- Fixed a startup failure in extensions such as Browser and Sandbox when they load the Code Mode adapter outside Pi’s module loader. The npm package now ships minified JavaScript.
- Code Mode now saves previews of large nested tool calls and omits images inspected only inside a cell from saved sessions. Live tools still receive the full results, and images returned by `exec` and `wait` remain available after reopening. [Give your agent this prompt to clean up images in older sessions](https://github.com/IgorWarzocha/howaboua-agent-stuff/blob/main/docs/clean-up-code-mode-images.md).
- In Code mode, `exec` and `wait` can now return early when Pi immediately queues your steering message in an empty queue. The cell and shell commands keep running, and their output stays available. Other nested tools may still need to finish before Pi delivers your message.
- Auto reasoning now recommends low effort for execution and reconnaissance, higher effort when progress stalls, and a return to your minimum once the path is clear.
