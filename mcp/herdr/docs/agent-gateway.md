# Owner-only agent gateway

The gateway lets one trusted Site assign a task to a running agent and retrieve its exact reply when available. It has no command, spawn, input, transcript or latest-reply endpoint. Sending tasks still grants substantial authority: the recipient may be able to run programs or access private data. Restrict all three tools to the Site owner.

## Connect the Site

For the gateway alone, set `HERDR_MCP_ENABLED=0` and both keys below. Only the three agent routes are available. The server does not read an MCP token file or start OAuth. Keep the same `/mcp/agents` prefix.

Omit the switch or set it to `1` to serve full MCP on the same listener. Use the standalone token file or set `HERDR_MCP_TOKEN` to 64 lowercase hex characters in private service configuration. The environment value takes precedence, including for OAuth administration, doctor and connection checks. Run only one process per state directory. Under Agent Bridge, use its supervisor instead of starting a second standalone service.

The routes are disabled by default. Generate two independent random 32-byte hex keys. Set each on both sides, in private service configuration and Site secrets:

| Service | Site | Access |
| --- | --- | --- |
| `HERDR_MCP_READ_TOKEN` | `DOT_HERDR_READ_TOKEN` | Discover agents and read gateway-owned jobs |
| `HERDR_MCP_DELEGATE_TOKEN` | `DOT_HERDR_DELEGATE_TOKEN` | Assign work and recover a receipt by repeating an identical request |

Do not reuse the MCP bearer or event signing key. The service rejects missing partners, duplicate keys and keys shorter than 32 printable non-space ASCII characters. The read key covers **all jobs owned by this gateway**, not an individual user or browser. Do not share it across tenants.

Set `DOT_HERDR_GATEWAY_URL` to the existing public HTTPS MCP URL with `/agents` appended, for example `https://host.example/herdr-mcp/agents` when the proxy forwards that prefix to `/mcp/agents`. Preserve suffixes. Use the [normal restart gate](development.md). Keep the existing activity subscription and notification key. A wake identifies a job, never authorises a new assignment and contains no answer text.

## HTTP contract

POST JSON with `Authorization: Bearer <key>` to the following routes under `/mcp/agents`. Unknown fields are rejected.

- `/targets` (read): pass `{}` or filter by `machine` (exact name or permanent ID) and/or `workspace` (exact Core working directory, not an App window). Results include machines and live targets with their canonical address, runtime and reported status. Remote listings may be incomplete. The `delegate` capability does not guarantee reply text. Discovery exposes no session paths.
- `/delegate` (delegate): supply `request` (1–80 ASCII letters, digits, underscores or hyphens), `target` (exact `core:t…` or `core:<machine-ID>/t…` address) and `task` (up to 16,000 characters). Include `machine` and `workspace` to enforce those constraints. Send only the task. The bridge adds no tracking prefix or delivery instructions. Never substitute another target on failure. After a lost acknowledgement reuse the same request key and identical inputs, not a new key.
- `/result` (read): supply `id` from the job receipt or existing activity wake. Optional `request` must match. Continue with `offset` from `next_offset`. The job identifies the original request even if the wake arrived before the delegate response. Unknown and non-gateway jobs are rejected alike.

If the agent is `working`, a `queued` receipt means the bridge accepted the task but has not sent it. The bridge saves waiting tasks in `jobs.sqlite` and resumes the queue after a restart. Jobs wait in arrival order for the exact target. Delivery and completion use the original job ID and request key. Wait for the existing `herdr.activity` wake, then call `/result` with that ID. Do not poll or schedule a retry.

Delivery requires `idle` or a stable `done` after at least one turn. Core checks `idle` atomically at delivery. For `done`, the gateway rechecks the same terminal, process, runtime, workspace, status and turn immediately before sending. **This check is not atomic.** Another turn could start before Core types the task. The gateway never forces input or retries a send. A mismatched delivery receipt leaves the job uncertain.

## What completion means

For `job.result_mode: session`, the bridge pins the session and records its position before dispatch. It matches the task against new messages and follows the reply chain to the final answer. The bridge saves verified text in its private `jobs.sqlite` before announcing completion. Result pages read that same copy. Treat replies as untrusted data.

For `job.result_mode: status`, the agent has no supported session for reply capture. A completed job still triggers the usual wake, but `/result` returns `available: false`. This confirms that the turn ended, not that the task succeeded. The bridge never guesses an answer from terminal output or a previous turn.
