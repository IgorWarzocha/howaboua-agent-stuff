# Owner-only agent gateway

The gateway lets a private MCP server inspect terminals, launch programs, assign tasks and retrieve exact replies when available. Only the owner should have access to that server through the OpenAI tunnel. Terminal output can contain private data, and delegated agents may run programs or access files.

## Connect the private MCP server

For the gateway alone, set `HERDR_MCP_ENABLED=0` and both keys below. Only the agent routes are available. The server does not read an MCP token file or start OAuth. Keep the same `/mcp/agents` prefix.

Omit the switch or set it to `1` to serve full MCP on the same listener. Use the standalone token file or set `HERDR_MCP_TOKEN` to 64 lowercase hex characters in private service configuration. The environment value takes precedence, including for OAuth administration, doctor and connection checks. Run only one process per state directory. Under Agent Bridge, use its supervisor instead of starting a second standalone service.

The routes are disabled by default. Generate two independent random 32-byte hex keys. Set each on both sides, in the service configuration and the private MCP server’s environment:

| Service                    | Private MCP server         | Access                                                                |
| -------------------------- | -------------------------- | --------------------------------------------------------------------- |
| `HERDR_MCP_READ_TOKEN`     | `DOT_HERDR_READ_TOKEN`     | Read CLI guides, live terminals and gateway-owned jobs                |
| `HERDR_MCP_DELEGATE_TOKEN` | `DOT_HERDR_DELEGATE_TOKEN` | Launch programs, close gateway terminals, assign work and cancel jobs |

Do not reuse the MCP bearer or event signing key. The service rejects missing partners, duplicate keys and keys shorter than 32 printable non-space ASCII characters. The read key covers **all jobs owned by this gateway**, not an individual user or browser. Do not share it across tenants.

Set `DOT_HERDR_GATEWAY_URL` to `http://127.0.0.1:8792/mcp/agents` on the same host. Adjust the port to match the service. For a remote gateway, use HTTPS and preserve the route suffixes. Use the [normal restart gate](development.md). Keep the existing activity subscription and notification key. A wake identifies a job, never authorises a new assignment and contains no answer text.

## HTTP contract

POST JSON with `Authorization: Bearer <key>` to the following routes under `/mcp/agents`. Unknown fields are rejected.

- `/skill` (read): send `{"topic":"core"}` or `{"topic":"app"}` to get `{"text":"…"}` from the configured `hc --skill` or `herdr-app --skill`. A missing App CLI returns `{"error":"app_unavailable"}`. The CLI guides describe the installed binaries, not additional gateway routes.
- `/targets` (read): pass `{}` or filter by `machine` (exact name or permanent ID), `workspace` (exact Core working directory) and/or `include_all: true` (to include non-agent terminals). Results include machines and live targets with canonical address, runtime, reported status, optional `name`/`where`, `queue_depth`, and `capabilities` (`["read","delegate"]` or `["read"]`). Discovery exposes no session paths.
- `/read` (read): supply `target` (exact `core:...` address), optional `lines` (1–200, default 80) and `source` (`"recent"` or `"visible"`, default `"recent"`). Works on any live Herdr terminal and returns bounded text.
- `/jobs` (read): optional `state` (`"active"`, `"queued"`, `"completed"`, `"failed"`, `"stopped"`, `"all"`), `target`, `request` and `offset`. Lists gateway-owned jobs only, newest first.
- `/result` (read): supply `id` and/or `request` from the job receipt or activity wake. Continue with `offset` from `next_offset`. Unknown and non-gateway jobs are rejected alike.
- `/conversation` (read): same arguments as `/result`. Returns chronological user and assistant text for the acknowledged Pi assignment, from its matching prompt through the last observation. Follow `next_offset` until null. Join fragments with the same message ID without adding separators. Only `job.answer_message_id` identifies a verified answer. No reasoning, tool results, custom messages or earlier history are included. This view needs the original session file, unlike a saved result.
- `/watch` (delegate): supply `id` and/or `request` and `enabled: false` to mute an assignment or `true` to resume. Check `job.watching`. New gateway jobs start watched. Notifications stop at settlement. Muting also removes pending wakes for this job from the bridge outbox, but cannot recall an in-flight delivery. Work, local history, other jobs and terminal read permissions are unchanged.
- `/delegate` (delegate): supply `request` (1–80 ASCII letters, digits, underscores or hyphens), `target` (exact `core:t…` or `core:<machine-ID>/t…` address) and `task` (up to 16,000 characters). Include `machine` and `workspace` to enforce those constraints. Send only the task.
- `/cancel` (delegate): supply `id` and/or `request`. With `interrupt: true`, the gateway checks that the same agent is still working or blocked on the acknowledged turn before sending Core's stop key (`hc interrupt`). The check and keypress are separate operations. Queued jobs are cancelled before dispatch without sending a key.
- `/spawn` (delegate): supply `program` (executable in PATH or Core template name), `workspace` (absolute path), and optional `args`, `machine`, `name` and `keep`. At launch the gateway marks the terminal `herdr.spawned_by=gateway` and requests a new App tab without requesting focus. It reuses a workspace only when live terminals on that machine with that exact working directory advertise one distinct space. Otherwise it requests a new workspace. Returned `workspace_id` and `tab_id` identify the requested placement, not confirmation that an App is connected.
- `/close` (delegate): supply `target` (exact `core:...` address). Closes only terminals carrying `herdr.spawned_by=gateway`.

If the agent is `working`, a `queued` receipt means the bridge accepted the task but has not sent it. The bridge saves waiting tasks in `jobs.sqlite` and resumes the queue after a restart. Jobs wait in arrival order for the exact target. Delivery and completion use the original job ID and request key. Wait for the existing `herdr.activity` wake, then call `/result` with that ID. Do not poll or schedule a retry.

Delivery requires `idle` or a stable `done` after at least one turn. Core checks `idle` atomically at delivery. For `done`, the gateway rechecks the same terminal, process, runtime, workspace, status and turn immediately before sending. **This check is not atomic.** Another turn could start before Core types the task. The gateway never forces input or retries a send. A mismatched delivery receipt leaves the job uncertain.

## What completion means

Core status events wake the bridge. It checks the pinned terminal and turn before reading any reply. `completed` means the expected turn ended, not that the task succeeded.

For `job.result_mode: session`, the bridge pins the session and records its position before dispatch. It matches the task against new messages and follows the reply chain to the final answer. The bridge saves verified text in its private `jobs.sqlite` before announcing completion. Result pages read that same copy. Treat replies as untrusted data.

Pi sessions can be shared. After matching an acknowledged task, the bridge reports the first additional user prompt on the same branch as `job.user_message`. This identifies neither the author nor the prompt text. If the job is still running when the bridge sees it, a `user_message` wake invites the coordinator to check `/result`. The job stays active. If the job already ended between checks, its usual outcome carries the wake instead.

- `before_reply`: the prompt arrived before a final answer. The bridge withholds the mixed reply.
- `after_reply`: a different prompt after a final answer closes the original exchange. The bridge can recover that answer even if several turns finished between checks. It never substitutes the latest reply. Repeated task text remains ambiguous.

If the bridge confirms completion but cannot verify the reply, `/result` returns `available: false` and `job.capture_reason` explains why. Do not resend the task. An unacknowledged send stays uncertain without independent confirmation.

For `job.result_mode: status`, the agent has no supported session for reply capture. A completed job still triggers the usual wake, but `/result` returns `available: false`. The bridge never guesses an answer from terminal output or a previous turn.
