---
"@howaboua/pi-roam-codex-conversion": patch
---

- Run persistent JavaScript in Code Mode or use Notebook for TypeScript cells, checkpoints and shared notebooks.
- Edit files, run shell commands and inspect images, audio and video from the conversation.
- Notebook now identifies live-only values and host functions that prevent checkpoint recovery. Release them or replace them with data before retrying.
- Cancel a wait without stopping the background shell. Code Mode shows command output as text and labels console warnings and errors.
- Guardian’s rules also cover the shell commands an agent runs from Code and Notebook.
- See running shells and uncollected exits after context rollover in Code and Notebook. Exit notices identify the command.
- Distinguish cells waiting to start from cells already running in Steps.
- On Howaboua Google Interactions models, `view_media` sends the original image, audio or video file to Gemini. Other models keep the usual viewer.
- See errors and running cells first when a cell prints a lot. Set `max_output_tokens` to control how much comes back.
- The agent names its session once it knows what you want.
- The agent can look up what each Roam tool does, not just its arguments, and sees which actions to check with you first.
- When the model can’t view an image, the agent tells you which setting to change.
- The agent no longer gets a description of the software it runs in, just what it can do.
- When a model sends several cells in one turn, they run one after another instead of failing with “Notebook is busy or closed”.
- Cells run when a model names the source `input` or sends it without JSON, instead of failing. A chat with a broken call in its history keeps working on every model.
- OpenAI models that support it now write cells as plain source instead of escaped JSON.
