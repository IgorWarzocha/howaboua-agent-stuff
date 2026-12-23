---
"@howaboua/pi-codex-conversion": major
---

**BREAKING**

- TS Notebook, Psychoscript Notebook, Psychoscript Code, VM Code and Code are gone as modes. Whichever you picked, you’re moved to the one that’s left: Psychoscript cells, with **PCC Notebook** on. On Node.js 22 or 23 you get VM Code, without the notebook.
- Your old notebooks, profiles and pins are no longer loaded, and the `notebook` tool is gone. The files stay on disk. Run `/notebook convert` in a project to have the agent move the useful parts.
- Cells can’t import npm packages, use Node APIs or check types, as TS Notebook could. The agent uses its tools for that.
- The normal system prompt is gone and so is the **Compact system prompt** setting. Everyone gets the compact one. Your own system prompt stays.
- Auto reasoning and a time reminder every 60 minutes are now on if you never set them. Turn them off in `/pcc`.
- `view_media` replaces `view_image` and `read_audio`. Prompts, skills or permission rules that name the old tools need the new name.
- Custom `apply_patch` and `view_image` programs in `tools.customRustBinariesDir` are no longer used. `exec_bridge` still is.

**FEATURES**

- **PCC Notebook** shares ready-made scripts and values between you and the agent in `.pi/notebook.ts`. Every chat in the project can run them by name, and `store()` keeps values for the whole project. Edit it with `/notebook`. It needs Node.js 24+ or Bun 1.4+.
- `/pcc recommended` shows what differs from the recommended settings and applies it if you agree.
- Collapsed results show up to five rows of output.
- Syntax errors in a cell show the line, the column and the character.
- `apply_patch` accepts numbered hunk headers such as `@@ -5,6 +5,7 @@`.
- `view_media` opens images, audio and video. Any model that sees images can watch a video as frames with their times, get an overview of a long one and zoom in on a moment.
- Hearing and real video come with our providers. GPT-6.3 Astra through Pi Codex Provider hears audio and the sound of a video. Gemini 4 through Pi Google Interactions gets the original file.
- Video, HEIC photos and most audio need `ffmpeg`. Without it, the agent tells you and offers to install it.
- Images and `apply_patch` no longer need bundled programs, which makes the package much smaller.

**FIXES**

- Chats no longer stop with “Grammar tool call "exec" requires argument "code" to be a string”, including ones already stuck on it.
- Cells run when a model names the source `input` or sends it without JSON.
- Pressing Esc during a tool call in VM Code keeps variables and functions when the cell can stop cleanly. Values saved with `store()` always survive.
- Collapsed results fit the terminal width without blank rows between lines.
- Gemini’s media labels no longer appear twice.
- Pi Codex Conversion reads the current Notes window even when it loads before Agent Comms.
- Too much media in one cell is refused with a clear message. The limits are 4.5 MiB per image, 32 MiB of images per cell and 62 MiB of audio.
