# Roam parity gaps and missing hooks

## GitHub Watch: developer messages

The TUI can deliver updates as developer messages through PCC. Roam's `OpenHarness.submit` accepts user input with a plugin author. Steering changes when the agent receives it, not its role. The transcript shows a summary while the agent receives the full update.

## Provider: subscription models and account controls

- **Daybreak Blue and Red** are additional Codex subscription models. A catalog entry does not establish account access. The Daybreak switch requests access on the selected model; it does not select Blue or Red.
- **Luna Reserve.** An allowance may appear in usage. Switching requires backend authorization, a private conversation-only model override and safe restoration. Roam requires a listed model, and changing the main conversation’s selection also changes the session default. The failure hook can observe a failure but cannot redirect the request. Roam does not switch to Reserve or spend a reset credit as a substitute.
- **Usage.** The conversation ledger groups models under `openai-codex` across Direct and subscription routes and all accounts sharing that ID. It cannot separate accounts. Estimated costs are not subscription charges. Account limits and expiring reset credits come from a separate subscription check.
- **Persistent mode** uses the main conversation’s composer, not a slash command. It does not switch models or lock roles. The working budget guides an active turn. A final answer ends it.
- **Auto-redeem resets** is opt-in and runs on the Roam server. It checks for new credits every 15 minutes instead of relying on terminal usage events. No system job runs while the server is stopped. Credits can expire during downtime. An interrupted redemption is not retried automatically.
- **Codex diagnostics** appear in the **Codex log** side pane. Download up to 100 recent records per conversation. The worker keeps them in memory, so restarting it clears the log.

## Provider: custom routes

Roam can change the request body for a model on another provider. It cannot add transport headers through that hook. Native cache warming skips the hook, so a warmed prefix can differ from the next Responses Lite request. Custom routes do not enable encrypted compaction.

## Provider: encrypted compaction and Kept user messages

Codex V2 and Both require an encrypted compaction result and control over which user messages survive. The bundled Codex transport can observe raw output items, but Durable chooses the retained suffix before `CompactionTask.beforeCompact` and accepts a text summary, not a replacement message sequence. Neither the model context window nor Comms rollover tail implements the TUI's retained-user-message budget.

**Needed:** a provider-native compaction result that can be stored and replayed intact, plus control over retained messages before the cut.

## Provider: idle keepalive and intelligent prewarming

The stock Codex models do not advertise cache lifetimes. Sending an idle request can consume quota and replace the active WebSocket continuation. A shared cache key does not preserve that continuation.

**Needed:** a host hook to schedule the bundled transport’s `preconnectWebSocket` for the right conversation and a way to refresh the cache without replacing its continuation. Verify the next real turn still uses the correct conversation and prefix.

## Comms: rollover, sharing and activation

- **New context.** Conversation carries dialogue from the checkpoint round. Full also carries completed tool groups. Both use bounded text excerpts. Images, attachments and native tool messages are not replayed. The original transcript remains available. Exact replay needs a handoff that accepts native message groups and attachment references.
- **Rollover controls.** Roam maps the old `newWindowRequests: "pi-limits"` setting to Off. **Normal compaction** controls manual and threshold summaries, not `new_context`. Idle rollover uses a timer after an answered run with a fresh checkpoint. It can run before the next input, unlike the TUI’s input-time check.
- **Sharing.** Notes are local by default. Enable **Share subagent context** to let the main agent and active named subagents read each other’s Notes and history. Writes remain local. Roam has no remote Notes backend or remote session lookup.
- **History.** Ranked search returns up to 20 hits from before the current window. A role filter, a peer search or a conversation without a previous window uses paged literal search instead. Roam filters by user or assistant and does not offer the TUI’s window listing or `recent_first` option.
- **Board.** Roam exposes ten actions and accepts a list of recipients in `notify`. Busy subscribers receive previews before the next model request. If that run ends first, the next run gets the queued thread IDs. Roam does not scan all past subscriptions for unread posts.
- **Activation.** Roam does not implement the TUI's Notes model whitelist, role switching or Pi-specific eligibility checks. These are product differences, not established hook limitations.

## Comms: nested `new_context` in Code and Notebook

In Roam, save a checkpoint with `notes`, wait for success, then call `new_context` directly. With **Task-completion rollover** enabled, `resume: false` lets the agent answer first. Only a successful answer in that run qualifies.

The TUI also accepts an unadvertised `tools.new_context()` inside a cell. The original `exec` call ID links the cell to its `wait` calls. All local writes in that cell must have succeeded. If the cell attempted none, the TUI checks completed predecessors in the original round or, if there were none, the preceding tool round. Immediate rollover propagates termination through PCC. `resume: false` leaves the run active for the final reply.

Roam and Durable 1.10 and 1.11 preserve `callers: ["model"]`. Nested `executeTool()` resolves only `agent.callable`, which excludes `new_context`. Durable also discards nested `control.handoff` and `control.terminate`. Adding a hidden alias cannot change either rule.

**Needed:** a way for an authorised cell to request rollover through the direct tool's permission checks and hooks, without granting access to other tools. The host must let PCC stop the cell and return the handoff through the active `exec` or `wait` call.

## Other host differences

- **Voice:** Ask’s TUI wait and handoff announcements require an active Live Voice receiver. Roam 1.11 has no such receiver. Inbox delivery still works. The TUI Browser’s voice-only setting controls startup, not spoken notices.

- **PCC model scope:** prompt sections and the tool catalogue receive the provider type and model ID, but not the model API. If Automatic misses a third-party provider, add a `provider/modelId` override.
- **PCC:** Roam controls the Steps display. Inside Code and Notebook, PCC runs shell commands directly. A host tool hook sees the cell, not a separate shell invocation. Command metadata after execution supports discovery, not pre-execution approval.
- **Ask:** `/grill` and `/fold` appear in composer completions when enabled. Replies use Inbox rather than TUI panels, Herdr blocking or Shepherdr. The main agent can list pending subagent questions and answer them through Ask. Only a person can confirm a handoff.
- **Skills:** discovery uses the conversation environment, not Pi's loaded package catalog and filters. PCC takes a command object rather than a bare string.
- **Browser:** screenshots return JPEG images in the tool result. The TUI saves PNG files.
- **Subdir Agents:** only literal command paths trigger discovery. Paths inferred from shell output do not.
- **Web Run and Imagegen:** granted providers replace terminal credential configuration. Workers use native tool calls and networking rather than Pi's service bus and proxy dispatcher. Imagegen stores session Image Things rather than project files unless explicitly exported.

## Comms: control the manual compaction cut

With **Normal compaction** off, manual `/compact` differs from the TUI in two ways:

- **Missing or stale checkpoint.** The TUI asks the agent to save a checkpoint first, using any instructions after `/compact` to guide the save. Roam Comms declines without changing the context or starting a turn. Roam shows “Nothing to compact yet”, the same message it uses for a short history. Ask the agent to save a checkpoint, wait for its reply, then retry `/compact`. Instructions on the successful retry go into the handoff, not a checkpoint request.
- **History kept after a successful cut.** With **Rollover tail** off, the TUI carries no prior conversation into the next model request. Roam keeps recent messages and tool results even with the tail off. Durable uses its recent-token budget to choose the first entry to keep (`firstKept`) before calling `CompactionTask.beforeCompact`. Comms replaces the older history with a Notes index instead of a generated summary, but cannot move that boundary. Neither host deletes the original transcript.

**Needed:** a manual compaction handler before range selection that can request a checkpoint, then atomically reset the context with a chosen tail and wait for user input. Keep overflow recovery native.

## PCC: persist a reminder before inference

The TUI checks **Current time reminders** when it admits a request for inference. If a reminder is due, it appends the UTC timestamp to conversation history before the model sees the request. Retries reuse the timestamp.

Roam freezes the request history before `GenerationTask.beforeRequest`. PCC saves a due timestamp and adds it to that request if absent. This works on tool-free turns and retries reuse the saved timestamp.

**Missing:** atomic persistence and request admission. Cancellation after the save can leave a reminder in history that no model has seen.
