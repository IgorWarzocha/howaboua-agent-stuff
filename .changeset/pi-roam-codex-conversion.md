---
"@howaboua/pi-roam-codex-conversion": patch
---

- Run persistent JavaScript in Code Mode or use Notebook for TypeScript cells, checkpoints and shared notebooks.
- Edit files, run shell commands and inspect images, audio and video from the conversation.
- Notebook now identifies live-only values and host functions that prevent checkpoint recovery. Release them or replace them with data before retrying.
- Cancel a wait without stopping the background shell. Code Mode shows command output as text and labels console warnings and errors.
- See running shells and uncollected exits after context rollover in Code and Notebook. Exit notices identify the command.
- Distinguish cells waiting to start from cells already running in Steps.
- On Howaboua Google Interactions models, `view_media` sends the original image, audio or video file to Gemini. Other models keep the usual viewer.
