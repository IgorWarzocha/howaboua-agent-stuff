# PCC

PCC lets the agent work through short TypeScript cells that call its tools, with a project notebook for scripts worth keeping. Turn cells off in Settings to keep Roam’s native tools.

- **Cells** (`exec`, `wait`): run TypeScript cells with persistent bindings. Types are erased, not checked. Send `// @exec: {"reset":true}` alone to clear bindings without losing values saved with `store()`. To set limits for one cell, start it with `// @exec: {"yield_time_ms": 10000, "max_output_tokens": 1000}`.
- **PCC Notebook**: scripts and values shared by every chat in a project.
- `apply_patch`: edit files with patches delimited by `*** Begin Patch` and `*** End Patch`.
- `view_media`: inspect images and sample video frames on the conversation’s machine. HEIC/HEIF conversion and audio processing require `ffmpeg`. Video also requires `ffprobe`. On [Howaboua Google](../google-interactions-provider-beta/) Interactions models, pass only `path`. Gemini receives the original file, up to 16 MiB.
- `change_reasoning`: on supported models, the agent can raise reasoning effort during a turn. PCC restores the initial level afterwards unless you changed it yourself.
- In-scope models get concise Roam instructions and built-in tool descriptions. They are written in shorthand to use fewer tokens, even with cells off. In cells, recognised Roam and Skills instructions use the same tool names as the cell. User instructions and unrecognised sections stay unchanged.
- Model scope (`all`, `automatic`, `selected`) and per-model `provider/modelId` overrides.
- **Persistent**: choose it in the thinking level menu to have the agent keep working until your goal is done. It gets a sleep tool and a 24-hour budget that renews after 12 hours. A final answer still ends the turn.
- **Current time reminders**: before inference, PCC saves a due UTC timestamp in history and includes it in the request, even without tool calls. Retries reuse the saved timestamp. Compaction resets the interval.

## Calling Roam tools

In cells, pass a patch string directly to `tools.apply_patch(patch)`. Call `await tools.models({})` to list configured classifiers and image generators. Use the returned provider/model ID with `classify` or `generate_images`. These requests send the supplied inputs to that provider and may incur charges.

For an in-scope model with access to the PCC controls, `exec` replaces Roam Code Mode. Model-only tools stay direct. With execution off, outside scope or without all required controls, Roam keeps its native interface.

PCC reads the conversation’s callable registrations for each cell. Roam records changes to the tool list as chronological prompt updates rather than rewriting the initial list. Use the signatures in the prompt directly. For other tools, inspect only what you need:

- `text(api())` lists names.
- `text(api("docs"))` lists actions with their arguments and a one-line description, followed by the group’s instructions. For a standalone tool, `text(api("browser"))` shows its description and argument notes.
- `text(api("docs", "list"))` shows one action in full.

`ALL_TOOLS` lists `{name, description}` pairs with the same text as `api(name)`, not registration records. Discovery never runs a tool. `await tools.docs({})` lists actions and arguments. An empty call to a standalone tool still runs it.

Names include enough of the namespace to distinguish tools, such as `coding_tools`, `coding_project_make`, `mcp_server` and `mcp_files`. Tools that already take an `action` argument stay separate, so `mcp_resources` receives its original arguments. You can also call the original qualified Roam names directly.

Every call goes through Roam’s native checks. A saved alias cannot silently switch targets. If its registration changes, use the registered name or reset the session. After a yield, `wait` returns only new output.

Before the first request with cells on, PCC adds a snapshot of binding names to the conversation. It reuses that snapshot while it remains in context, even as cells change bindings. Code takes a fresh snapshot after a reset or compaction. For current Notebook state, use `status`.

## PCC Notebook

The project notebook is one file, `.pi/notebook.ts`, with scripts and values you and the agent share. Every chat in the project can use them by name:

```ts
// Lists dependencies that aren't pinned to an exact version
async function findLoosePins() {
	const { output } = await tools.exec_command({ cmd: "cat package.json" });
	const deps = JSON.parse(output).dependencies ?? {};
	return Object.entries(deps).filter(([, version]) => /^[\^~]/.test(version));
}
```

Open **PCC Notebook** from the **+** menu of a chat to add, edit or delete scripts, or to ask the agent to run one. You can also edit the file anywhere else. Changes reach open chats with their next cell.

The agent reads each script’s name, arguments and the comment above it. It can save its own scripts and repair ones that stop working. If the file has a mistake, the pane shows it, the agent is told, and the last working version stays in use.

- Write functions, `const`, `let` and `class` at the top level. Types are optional and not checked. Imports don’t work.
- Loading the file only declares things. Scripts can’t call tools until a cell runs them.
- With the notebook on, `store()` and `load()` keep their values in `.pi/notebook.json` for the whole project.
- Both files are plain text in your project. Commit them if you want to share them. **Don’t put secrets in them.**

Turn off **PCC Notebook** in PCC’s settings to keep the agent away from both files. You can still edit the scripts.

## Execution cards

Roam’s **Transcript → Detail level** controls how calls appear. Open **Steps** for source, output, errors and elapsed time. PCC summarises nested calls in dispatch order, including failed commands and changed files. Results such as web sources and generated files can still appear in the conversation.

Command summaries and automatic guidance discovery use only commands and working directories that appear verbatim in quotes in the cell source. PCC omits runtime expansions from the summary. The source itself stays visible, so keep credentials out of it.

A yielded cell has a `cell_id` for `wait`. Errors, running cells and failed nested calls come before the output, so a long result cannot hide them. A cell returns up to 10,000 tokens unless you set `max_output_tokens`, or `max_tokens` on `wait`. A running command has a separate `session_id` for `write_stdin`. These labels describe the state when the step returned. A command can keep running after its cell finishes.

## Media in cells

Use `content(await tools.view_media({path: "clip.mp4", start: 2, end: 5, fps: 1}))` to send the model a summary and timestamped frames. For a still image, pass just `path`. A cell only sends what it emits. Printing the result with `text()` omits embedded media URLs.

`content()` accepts a string, a typed content block or a list of blocks. `image()` accepts a base64 image data URI, an object with `image_url`, or a typed image block. `generatedImage()` also prints the optional `output_hint`. To inspect a saved Imagegen result, use `content(await tools.view_media({path: result.images[0].absolute_path}))`.

GPT-6.3 Astra with Howaboua Codex can also hear clips. Use `content(await tools.view_media({path: "call.wav", start: 5, end: 15}))` or pass a base64 audio data URI, `{audio_url}` or a typed audio block to `audio()`. Other models receive a notice instead of the recording. For silent video inspection, set `modalities: ["frames"]`.

## Shell sessions

cells omit Roam’s `read`, `write`, `edit` and `bash` tools. Use `tools.apply_patch` for targeted edits and `await tools.exec_command({cmd: "pwd"})` to run a command on the conversation’s machine.

Turn off **Allow shell commands** to use cells without direct shell access. This resets the PCC runtime, closes active PCC shells and removes `tools.exec_command` and `tools.write_stdin`. Other tools, including file editing, remain available. This setting does not restrict what those tools can do or change Roam’s native tools outside PCC.

`exec_command` accepts `workdir`, `shell`, `login`, `tty`, `yield_time_ms` and `max_output_tokens`. It returns output with an exit code or a running `session_id`. Use `tty: true` for input. Interactive commands require Roam’s native terminal service and the agent’s Work grant. They never fall back to another machine.

Use `await tools.write_stdin({session_id, chars: "yes\n"})` to send input or omit `chars` to read. To stop a command, pass only `session_id` and `terminate: true`. Shell IDs belong to the conversation, not to `wait`. They don’t survive a worker restart. Unattended exits notify the owning conversation and can start a model turn while idle.

After a context rollover, cells list running commands and exits with uncollected output. Exit notices include the command. If the notice truncates the output, read it with `tools.write_stdin` using the original `session_id`.

## Settings

If your settings differ from the recommended ones, **Use recommended settings** shows what would change before you apply it.

- **General**: cells, PCC Notebook, model scope, shell permission, auto reasoning and current time reminders (`Off` / `30 min` / `60 min`, custom values preserved).
- **Model overrides**: per-`provider/modelId` On/Off overrides (remove to follow model scope).
- **Image description model**: off by default. Turn on **Image description fallback**, then choose a model. For text-only models, PCC sends still images to that model in a separate uncached request that may incur charges.

## Nested guidance

Install `npm:@howaboua/pi-roam-subdir-agents` separately for nested `AGENTS.md` discovery.
