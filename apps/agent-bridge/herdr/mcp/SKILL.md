---
name: herdr-mcp-setup
description: "Use when setting up herdr-mcp or operating Herdr through its MCP tools."
---

For installation, follow [SETUP.md](SETUP.md): inspect, explain requirements, ask which tunnel and client, then verify each setup step. Platform recipes are in [docs/setup.md](docs/setup.md), and connector templates in [docs/clients.md](docs/clients.md). Stop when verification fails.

Install this directory alone with Node.js 26.12.1+ and Herdr Core (`hc`) 0.1.23+. Run them in the same OS environment and user context. Herdr App is optional for window control. Neither a notification listener nor Agent Bridge is required.

The token gives shell-equivalent access. Recommend a dedicated Herdr session. **HUMAN:** accept the risks, complete provider logins and administrator approvals, and paste the existing token into bearer clients. Never put it into chat or tracked files. For ChatGPT, use [OAuth setup](docs/oauth.md) and approve its request on the bridge host; no bridge token enters the browser. Never run Serve/Funnel reset or alter another service's route or port exposure. Use SETUP.md's Quirks table for setup failures.

## Day-to-day use

Call `herdr_skill` for the installed guide, then use `herdr` with an `args` array or a quoted `command` string. Each example is a separate call. Substitute an actual ID from `list`.

```json
{"args":["list"]}
{"args":["get","core:t1"]}
{"args":["read","core:t1","--lines","80"]}
{"args":["guarded-send","core:t1","idle","Review the current changes"]}
{"args":["wait","core:t1","--timeout","25000"]}
{"args":["reply","core:t1"]}
{"args":["--machine","build","spawn","--name","review","--cwd","/absolute/project","--","pi"]}
```

`list` shows live terminals and the machine catalogue. IDs are `core:tN` locally and `core:<machine-ID>/tN` remotely. A permanent ID survives machine renames. Names and new programs default to local. Prefix a command with `--machine <name-or-ID>` to scope it. A selector must agree with an explicit target. Resolve duplicate names with an ID. Never retry a remote mutation locally.

Slow remote machines can be missing from a combined list. Check `machines`, `health <name-or-ID>` and a scoped list before assuming a terminal closed. `history` shows retained exits. Use an explicit ID to inspect a finished terminal. Configure machines with `hc machine add` on the bridge host.

## Send work

Use `spawn [--name NAME] [--cwd /absolute/path] [--keep] -- PROGRAM [ARGS...]` for a new independent terminal. Inspect readiness with `get` and `read`. If a template reports `first_message.sent:false`, the terminal exists but its task was not delivered. For placement in a visible workspace, use [App commands](docs/app.md). New spaces and tabs default to background placement.

`send TARGET [--wait [--timeout ms]] TEXT` submits input, including commands to shells (with `--wait`, waits for that turn up to `HERDR_MCP_WAIT_MAX`). `put TARGET /absolute/file` copies a local file beside a terminal (including remote machines). Prefer `guarded-send TARGET idle TEXT` when the program must be idle. It requires the exact reported state, not `done` or unknown. `steer TARGET TEXT` requires `working`. Delivery is not completion. `interrupt` requests a stop without killing the terminal. Use `close` only to end the program. See [Core controls](docs/controls.md) for child agents, recovery and attention.

For a task-specific receipt, use `delegate REQUEST_KEY TARGET TASK [TARGET TASK ...]` with up to eight Core Pi agents (busy panes queue in arrival order). Choose a unique key for each batch. Reuse it only for the identical request. After reconnecting, inspect `jobs`, `job ID` and `result ID`. `job stop ID` stops tracking, not the agent. Never resend uncertain work automatically. See [tracked jobs](docs/jobs.md) and the [plain Pi extension](docs/pi.md).

## Read a result

`read TARGET` defaults to `recent-unwrapped`. Use `--source visible` for the current screen. `truncated:true` marks incomplete output. Neither source guarantees a transcript. Do not infer agent status from text displayed inside a terminal.

Use `reply <target>` for Pi's latest completed assistant text, without terminal wrapping or borders. The bridge follows the exact reported session path and returns text blocks only, never reasoning or tool payloads. It does not search other sessions by working directory. Core requires `get` to report `status.app: pi` and `labels['pi.session_file']`. The [standalone Pi extension](docs/pi.md) supplies that label. It is not a Core guarantee for every Pi installation.

Remote replies run the same bounded reader through Core on the owning machine and require Node.js there. Remote session paths are never opened on the bridge host. The result identifies `message_id`, `agent_status` and `newer_activity`. It is the latest completed reply on the **last persisted branch**, not proof the current task has finished. Pi can switch its live branch before writing another record. Failed, aborted or still-working turns may leave an older completed reply as the latest available one.

Long replies are paged. When `next_offset` is not null, call `reply <target> --offset <next_offset> --message-id <message_id>`. Offsets count Unicode characters. `--limit` accepts 1 to 30000 characters, default 16000. Remote pages can be shorter to fit the encoded transport budget. A changed latest message rejects continuation rather than mixing replies. `reply_unavailable` means no reliable completed reply could be read.

## Watching a pane

Use `wait TARGET` for reported agent state or, without status, program exit. `wait TARGET --match TEXT` watches only new output after the wait begins. Neither a state change nor an output match proves a particular prompt finished. `blocked` needs attention. An unknown status is not completion.

On `wait_timeout`, inspect `get` and `read --source visible` with the same target. If still needed, repeat the wait, not the input, until the user’s deadline. `HERDR_MCP_WAIT_MAX` caps each wait in milliseconds (default `90000`). A shorter `--timeout 25000` can help with [client deadlines](docs/clients.md#verify-discovery-and-long-waits).

Use `watch add terminal TARGET` for persistent local monitoring and `watch history` after reconnecting. [Watches](docs/watches.md) also cover jobs, remote machines and App workspaces. [MCP subscriptions](docs/push.md) invalidate the live directory for connected clients. Neither mechanism by itself starts a model turn.

## Recover safely

Inspect `code`, `message` and `next`. `wait_timeout` is a normal wait result. Other non-`ok` codes set MCP `isError`. A missing or invalid credential fails before the tool runs. Never print credentials or rotate them as a troubleshooting shortcut.

For a missing or ambiguous target, refresh `list` and confirm the ID. For `target_busy` or `target_blocked`, inspect the program before deciding whether to proceed. For `runtime_unavailable`, check machine health and run `npm run doctor` on the bridge host with the service settings. A timeout, cancellation or lost connection does not undo input. Check the target or receipt before trying again.
