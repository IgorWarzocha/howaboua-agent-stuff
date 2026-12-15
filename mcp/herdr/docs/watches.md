# Watches and activity

Use `watch` through the `herdr` tool. The bridge records changes locally. No relay or chat subscription is needed. Only workspace watches require the desktop App.

```text
watch add terminal core:t7
watch add workspace "Release review"
watch add machine build-host
watch add job JOB_ID
watch list
watch get WATCH_ID
watch history
watch history WATCH_ID --before 127
watch pause WATCH_ID
watch resume WATCH_ID
watch remove WATCH_ID
```

Use `list` for panes, `app list` for App spaces, `machines` for remote machines and `jobs` for job IDs. A leading `--machine NAME` scopes terminal and App workspace selection. The bridge resolves names once and saves IDs. Adding the same target again returns its existing watch, even when paused. Up to 64 watches can coexist.

Adding or resuming a watch takes a baseline without announcing earlier activity. Pausing stops observation. Removing a watch stops future observations but keeps its history and any queued deliveries. Neither action changes the target.

Jobs always record local history. Use the job ID to read it, even after removing a watch. Without a gateway the relay forwards all job outcomes. With a gateway, standalone jobs need an active job watch for forwarding. Gateway assignments start with notifications on. Use the [gateway watch switch](agent-gateway.md#http-contract) to mute one assignment independently of MCP watches.

## What gets reported

- `completed`: a successful process exit, an explicit done status, or an idle terminal with an advanced turn or completion counter. Where no counter exists, a change from working to idle also counts. This reports terminal activity, not proof of task success. Job completion requires the job's own matching result.
- `user_message`: the bridge saw another user prompt during a tracked [gateway job](agent-gateway.md#what-completion-means). Check the job receipt for timing. The session is shared, not blocked.
- `blocked` or `failed`: a request for attention or an error, including unsuccessful process exits. Jobs with uncertain delivery report blocked. Inspect the job before deciding what to do.
- `disconnected` or `recovered`: a remote machine or observed target becomes unavailable or reachable again. Missing rows in a slow Core terminal list never prove exit.

Workspace watches follow current member panes and report each distinct outcome once per observation. A workspace completion means a member finished, not necessarily the whole workspace. If only App status is available, the App groups errors with blocked prompts. Watch a Core terminal directly for its exit code outcome.

`watch history [WATCH_ID|JOB_ID]` shows up to 50 changes, newest first. Pass `--before` with the returned `next_before` sequence to continue. Timestamps are UTC observation times. The history stores IDs, outcomes, times and delivery state, never terminal output. The private state directory contains `watches.sqlite`; records persist across bridge restarts.

## Observation and delivery

The bridge shares one `hc events --json` stream while Core observations are active. Changes trigger fresh reads. It reconnects after stream loss and polls independently for missed changes and machine health. Set `HERDR_MCP_WATCH_POLL_MS` to change the fallback interval (default 30000, minimum 1000). A transient state that changes back between reads may be missed. Check `watch list` for stream status, observation errors and pending delivery count.

Without a relay, entries stay `local`. Enabling delivery later does not send that history. To forward new events, configure `HERDR_MCP_EVENTS_URL` and `HERDR_EVENTS_TOKEN` together as described in [setup](../SETUP.md). Only the ID and outcome go to the relay. The bridge keeps pending notifications on disk and retries in order with the same idempotency key until the relay accepts them. A `delivered` record means relay acceptance, not proof that someone read it.
