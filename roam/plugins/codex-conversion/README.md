# PCC

PCC adds Code Mode and Notebook to Pi Roam. Pick an execution mode in Settings or turn execution off and keep Roam’s native tools.

- **Code Mode** (`exec`, `wait`): run JavaScript cells with persistent bindings. Send `// @exec: {"reset":true}` alone to clear bindings without losing values saved with `store()`. To set limits for one cell, start it with `// @exec: {"yield_time_ms": 10000, "max_output_tokens": 1000}`.
- **Notebook** (`exec`, `wait`, `notebook`): run erasable TypeScript with checkpoints, isolated experiments and named notebooks shared in a Git worktree.
- `apply_patch`: edit files with patches delimited by `*** Begin Patch` and `*** End Patch`.
- `view_media`: inspect images and sample video frames on the conversation’s machine. HEIC/HEIF conversion and audio processing require `ffmpeg`. Video also requires `ffprobe`. On [Howaboua Google](../google-interactions-provider-beta/) Interactions models, pass only `path`. Gemini receives the original file, up to 16 MiB.
- `change_reasoning`: on supported models, the agent can raise reasoning effort during a turn. PCC restores the initial level afterwards unless you changed it yourself.
- In-scope models get concise Roam instructions and built-in tool descriptions. **Compact system prompt** switches from plain English to shorthand, even with execution off. In Code and Notebook, recognised Roam and Skills instructions use the same tool names as the cell. User instructions and unrecognised sections stay unchanged.
- Model scope (`all`, `automatic`, `selected`) and per-model `provider/modelId` overrides.
- **Persistent**: choose it in the thinking level menu to have the agent keep working until your goal is done. It gets a sleep tool and a 24-hour budget that renews after 12 hours. A final answer still ends the turn.
- **Current time reminders**: before inference, PCC saves a due UTC timestamp in history and includes it in the request, even without tool calls. Retries reuse the saved timestamp. Compaction resets the interval.

## Calling Roam tools

In Code and Notebook, pass a patch string directly to `tools.apply_patch(patch)`. Call `await tools.models({})` to list configured classifiers and image generators. Use the returned provider/model ID with `classify` or `generate_images`. These requests send the supplied inputs to that provider and may incur charges.

For an in-scope model with access to the PCC controls, `exec` replaces Roam Code Mode. Model-only tools stay direct. With execution off, outside scope or without all required controls, Roam keeps its native interface.

PCC reads the conversation’s callable registrations for each cell. Roam records changes to the tool list as chronological prompt updates rather than rewriting the initial list. Use the signatures in the prompt directly. For other tools, inspect only what you need:

- `text(api())` lists names.
- `text(api("docs"))` lists actions with their arguments and a one-line description, followed by the group’s instructions. For a standalone tool, `text(api("browser"))` shows its description and argument notes.
- `text(api("docs", "list"))` shows one action in full.

`ALL_TOOLS` lists `{name, description}` pairs with the same text as `api(name)`, not registration records. Discovery never runs a tool. `await tools.docs({})` lists actions and arguments. An empty call to a standalone tool still runs it.

Names include enough of the namespace to distinguish tools, such as `coding_tools`, `coding_project_make`, `mcp_server` and `mcp_files`. Tools that already take an `action` argument stay separate, so `mcp_resources` receives its original arguments. You can also call the original qualified Roam names directly.

Every call goes through Roam’s native checks. A saved alias cannot silently switch targets. If its registration changes, use the registered name or reset the session. After a yield, `wait` returns only new output.

Before the first request in Code or Notebook, PCC adds a snapshot of binding names to the conversation. It reuses that snapshot while it remains in context, even as cells change bindings. Code takes a fresh snapshot after a reset or compaction. For current Notebook state, use `status`.

## Notebook

The Notebook pane shows the agent’s cells, results and bindings. The agent runs cells with `exec` and manages state with `notebook`. Call `notebook({})` for controls. Pass an action as a JSON string, for example `notebook({input: '{"action":"status"}'})`. Inside a cell, `await tools.notebook({action: "status"})` takes an object and returns `{message, details}`. Only unfiltered `status`, `list` and `diagnostics` run inside cells. Finish or terminate running cells before changing state.

### Private session

Cells share bindings. Use `status` to see which are in memory or offloaded, `pin` to protect names from `release` and `prune`, and `unpin` to remove that protection. Queries support case-insensitive `*` and `?` patterns. A `checkpoint` saves supported state. A `restart` restores the last checkpoint without rerunning cells. A `reset` clears the session but keeps saved profiles.

Use `save` with a name to keep a profile. For an experiment, checkpoint the state you want to start from, then start the cell with `// @exec: {"isolated":true}`. The cell runs on a copy and saves a candidate instead of changing live bindings. Isolation doesn’t undo tool calls or file changes.

Use `list` to find profiles and candidates for the current folder. **Loading either replaces all live bindings.** Save anything you want to keep first. The conversation’s JSON values saved with `store(k, v)` stay separate: loading a profile or candidate leaves them unchanged.

### Named notebooks

Use `books` to list notebooks in the conversation’s Git worktree. Use `open` with a name to open or create one. Each agent has its own live kernel. Completed cells record source and output previews. Use `checkpoint` to publish the journal and supported bindings together. If another agent published first, your checkpoint becomes a separate candidate and the published version stays intact.

Use `history` to find revisions, conflict candidates and unpublished drafts. Pass a revision to `open` to recover it without replay. Draft cells can be newer than the saved bindings. Use `fork` to save a separate copy without switching to it. Use `refresh` to reopen the published version or `close` to return to the private session. Before switching, checkpoint or fork your changes, or pass `discard: true` to leave them behind. Profiles and isolated cells belong to the private session.

Use `cells` to browse entries and `cell` to read one by number. An `edit` appends a new cell without running it. To run cell 3, send only `// notebook:run 3` to `exec`. This appends a result and repeats any external effects.

## Execution cards

Roam’s **Transcript → Detail level** controls how calls appear. Open **Steps** for source, output, errors and elapsed time. PCC summarises nested calls in dispatch order, including failed commands and changed files. Results such as web sources and generated files can still appear in the conversation.

Command summaries and automatic guidance discovery use only commands and working directories that appear verbatim in quotes in the cell source. PCC omits runtime expansions from the summary. The source itself stays visible, so keep credentials out of it.

A yielded cell has a `cell_id` for `wait`. Errors, running cells and failed nested calls come before the output, so a long result cannot hide them. A cell returns up to 10,000 tokens unless you set `max_output_tokens`, or `max_tokens` on `wait`. A running command has a separate `session_id` for `write_stdin`. These labels describe the state when the step returned. A command can keep running after its cell finishes.

## Media in Code and Notebook

Use `content(await tools.view_media({path: "clip.mp4", start: 2, end: 5, fps: 1}))` to send the model a summary and timestamped frames. For a still image, pass just `path`. A cell only sends what it emits. Printing the result with `text()` omits embedded media URLs.

`content()` accepts a string, a typed content block or a list of blocks. `image()` accepts a base64 image data URI, an object with `image_url`, or a typed image block. `generatedImage()` also prints the optional `output_hint`. To inspect a saved Imagegen result, use `content(await tools.view_media({path: result.images[0].absolute_path}))`.

GPT-6.3 Astra with Howaboua Codex can also hear clips. Use `content(await tools.view_media({path: "call.wav", start: 5, end: 15}))` or pass a base64 audio data URI, `{audio_url}` or a typed audio block to `audio()`. Other models receive a notice instead of the recording. For silent video inspection, set `modalities: ["frames"]`.

## Shell sessions

Code and Notebook omit Roam’s `read`, `write`, `edit` and `bash` tools. Use `tools.apply_patch` for targeted edits and `await tools.exec_command({cmd: "pwd"})` to run a command on the conversation’s machine.

Turn off **Allow shell commands** to use Code and Notebook without direct shell access. This resets the PCC runtime, closes active PCC shells and removes `tools.exec_command` and `tools.write_stdin`. Other tools, including file editing, remain available. This setting does not restrict what those tools can do or change Roam’s native tools outside PCC.

`exec_command` accepts `workdir`, `shell`, `login`, `tty`, `yield_time_ms` and `max_output_tokens`. It returns output with an exit code or a running `session_id`. Use `tty: true` for input. Interactive commands require Roam’s native terminal service and the agent’s Work grant. They never fall back to another machine.

Use `await tools.write_stdin({session_id, chars: "yes\n"})` to send input or omit `chars` to read. To stop a command, pass only `session_id` and `terminate: true`. Shell IDs belong to the conversation, not to `wait`. They don’t survive a worker restart. Unattended exits notify the owning conversation and can start a model turn while idle.

After a context rollover, Code and Notebook list running commands and exits with uncollected output. Exit notices include the command. If the notice truncates the output, read it with `tools.write_stdin` using the original `session_id`.

## Settings

- **General**: execution mode, model scope, compact system prompt, shell permission, auto reasoning and current time reminders (`Off` / `30 min` / `60 min`, custom values preserved).
- **Model overrides**: per-`provider/modelId` On/Off overrides (remove to follow model scope).
- **Image description model**: off by default. Turn on **Image description fallback**, then choose a model. For text-only models, PCC sends still images to that model in a separate uncached request that may incur charges.

## Nested guidance

Install `npm:@howaboua/pi-roam-subdir-agents` separately for nested `AGENTS.md` discovery.
