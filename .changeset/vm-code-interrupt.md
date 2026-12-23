---
"@howaboua/pi-codex-conversion": major
---

- **Breaking:** cells now run one way. Code, VM Code, Psychoscript Code, Psychoscript Notebook and TS Notebook are no longer separate modes, and the `notebook` tool, profiles, pins, checkpoints and isolated cells are gone. Cells accept TypeScript syntax without checking types and can’t import packages or use Node APIs. On Node.js 22 and 23 they run in VM Code.
- **Breaking:** old notebooks are not loaded. They stay on disk. Run `/notebook convert` in a project to have the agent move the useful parts.
- **PCC Notebook** shares ready-made scripts and values between you and the agent in `.pi/notebook.ts`. Every chat in the project can run them by name, and `store()` keeps values for the whole project. Edit it with `/notebook` and turn it on or off in `/pcc`. It needs Node.js 24+ or Bun 1.4+.
- **Breaking:** the short system prompt is now the only one, so the **Compact system prompt** setting is gone. Your own system prompt stays.
- New installs, and settings you never saved, now start with auto reasoning on and a time reminder every 60 minutes. `/pcc recommended` shows what differs from the recommended settings and applies it if you agree.
- Collapsed Code Mode results now fit the terminal width without adding blank rows between lines. Previews show up to five rows of output.
- Code Mode no longer repeats Gemini’s media labels below the corresponding tool results.
- In VM Code, pressing Esc during a tool call now keeps variables and functions when the cell can stop cleanly. If JavaScript is stuck, the evaluator still resets, but values saved with `store()` survive.
- Codex Conversion now reads the active Notes window before preparing the turn, even when it loads first.
- `apply_patch` now accepts numbered hunk headers such as `@@ -5,6 +5,7 @@` inside `*** Update File:` alongside plain `@@` and exact-line anchors.
- Cell syntax errors now point to the failing character and show the line and column without repeating the error label.
- Psychoscript cells now reject unsupported media types and oversized output. Keep encoded images under 4.5 MiB each and 32 MiB per cell, audio under 62 MiB and total media blocks at 128 or fewer. Printed text and traces omit embedded image data.
- Execution messages tell the agent what happened without naming internal modes, and say when to ask you to reload.
- Cells run when a model names the source `input` or sends it without JSON, instead of failing.
- Chats no longer stop with “Grammar tool call "exec" requires argument "code" to be a string”, including ones already stuck on it.
