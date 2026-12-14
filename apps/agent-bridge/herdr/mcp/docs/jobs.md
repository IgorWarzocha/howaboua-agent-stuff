# Delegate work and retrieve the exact reply

Use `delegate` when you want the bridge to track a Pi request across calls and restarts. Ordinary `send` and `spawn` calls never create jobs. No Herdr App, relay or subscription is required.

Choose Core Pi terminals from `list`. Each Pi process must report its status and absolute session path, for example with the [standalone Pi adapter](pi.md) or Shepherdr. Busy agents queue in arrival order in `jobs.sqlite` and resume across restarts. Keep session saving enabled. Remote machines also need Node.js on the Core execution path.

```text
delegate review-42 core:t1 "Review the migration" core:t2 "Check the rollback plan"
jobs
job JOB_ID
result JOB_ID
result JOB_ID 14000
watch history JOB_ID
job stop JOB_ID
```

Use a new request key for each batch: 1–80 letters, digits, underscores or hyphens. Pass 1–8 target and task pairs. Each task is one argument. Names resolve locally unless you prefix `delegate` with `--machine NAME_OR_ID`. Use `core:MACHINE_ID/tN` for remote panes in a mixed batch. Inspect jobs by ID without a machine prefix.

## Dispatch and recovery

The bridge checks every target before reserving the batch. A preflight failure sends nothing. Each pane can have only one tracked job in flight. Once reserved, the batch can partially succeed: each paste has its own receipt. Check every job, even when the command itself succeeded.

If the connection drops, repeat the **same key and arguments** to recover the receipts. A recorded request never sends again. A different payload with the same key is rejected. `jobs [OFFSET]` lists the newest receipts first, up to 50 per page. Use `next_offset` for the next page. `job ID` checks the current evidence for one receipt.

Each receipt identifies the job, request key, permanent machine and pane. `baseline_turn` is the preflight counter. `turn` and `started` come from Core when the send returns. Core checks literal `idle` atomically; for a finished `done` pane (`turn > 0`), the bridge rechecks the terminal, process, workspace, status timestamp and session immediately before sending and verifies the send receipt. A turn can advance when Pi blocks, so neither `started`, a changed counter nor an idle screen proves completion.

| State | Meaning |
| --- | --- |
| `reserved`, `sending`, `sent` | Input is pending, in flight or acknowledged. |
| `running` | Pi saved this request and reports work in progress. |
| `blocked` | Inspect the pane for a decision. The bridge never forces input. |
| `uncertain` | Delivery or settlement is unconfirmed. Tracking continues, including after a restart. |
| `completed` | Pi persisted an answer tied to the request. This does not certify that the answer is correct. |
| `failed` | Input was refused or never attempted, Pi failed or aborted, or the reply could not be attributed safely. Check `reason`. |
| `stopped` | You ended tracking with `job stop ID`. The agent may still be working. |

After restart, a reservation that never reached dispatch fails as `not_sent`. An interrupted send becomes `uncertain`. The bridge checks the original session for evidence instead of replaying the task. Use `read` to inspect the pane before deciding whether to stop tracking or interrupt work. Stopping tracking releases the reservation and ends automatic result discovery.

Jobs automatically record completion, failure and requests for attention in `watch history`. Both `blocked` and `uncertain` map to a `blocked` notification. A separate job watch is optional.

## Result identity

For standalone jobs, the bridge prefixes the prompt with `[Herdr request JOB_ID]` and matches the full submitted text against new user records in the pinned Pi session. It follows parent IDs through tool calls and requires a final assistant `stop` with nonempty text. A branch break, another user prompt or an intervening custom message ends attribution. Avoid extensions that rewrite input or inject custom messages during a tracked turn.

`result ID` returns `available: false` and the receipt until a verified answer exists. Otherwise it returns that answer's text, not reasoning, tool output or a newer reply. Pass `next_offset` back as `result ID OFFSET` until it is null. Offsets count Unicode characters. The bridge checks the saved record's digest on every page. Removing or rewriting that session can make the result unavailable.

For standalone jobs, `jobs.sqlite` in the bridge's private state directory stores receipts, session paths, cursors, digests and pending notification identities, not tasks or reply bodies. Pi retains the conversation itself.

[Agent gateway](agent-gateway.md) jobs share the same reservations, queue order and request keys. Both standalone `delegate` and gateway jobs queue work for a busy agent: a `queued` job keeps its ID and waits in `jobs.sqlite` across restarts until the exact agent is ready.

Gateway jobs send only the task. They store verified session replies in `jobs.sqlite` before announcing completion. Without a supported session, completion reports only the end of the turn (`available: false`). The gateway can retrieve only its own jobs, not standalone replies. Keep the same private state directory and Core session across restarts. Deleting job state removes gateway answers and the protection against replaying request keys.
