# Roam parity gaps and missing hooks

## GitHub Watch: developer messages

Roam attributes updates to the plugin through `<sender kind="plugin">`. The TUI sends them as developer messages when PCC is loaded. A Durable `write` entry can carry a system message during a run, but a system message alone cannot start one: Durable ends an idle run with `nothing_to_answer` unless the last other message needs a reply. Waking the agent needs an input, so updates use one format in both cases. The transcript shows a summary while the agent receives the full update.

## Provider: subscription models and account controls

- **Daybreak Blue and Red** are additional Codex subscription models. A catalog entry does not establish account access. The Daybreak switch requests access on the selected model; it does not select Blue or Red.
- **Luna Reserve.** An allowance may appear in usage. Switching requires backend authorization, a private conversation-only model override and safe restoration. Roam requires a listed model, and changing the main conversation’s selection also changes the session default. The failure hook can observe a failure but cannot redirect the request. Roam does not switch to Reserve or spend a reset credit as a substitute.
- **Usage.** The conversation ledger groups models under `openai-codex` across Direct and subscription routes and all accounts sharing that ID. It cannot separate accounts. Estimated costs are not subscription charges. Account limits and expiring reset credits come from a separate subscription check.
- **Persistent mode** uses the main conversation’s composer, not a slash command. It does not switch models or lock roles. The working budget guides an active turn. A final answer ends it.
- **Auto-redeem resets** is opt-in and runs on the Roam server. It checks for new credits every 15 minutes instead of relying on terminal usage events. No system job runs while the server is stopped. Credits can expire during downtime. An interrupted redemption is not retried automatically.
- **Codex diagnostics** appear in the **Codex log** side pane. Download up to 100 recent records per conversation. The worker keeps them in memory, so restarting it clears the log.

## Provider: custom routes

Roam can change the request body for a model on another provider. It cannot add transport headers through that hook. Native cache warming skips the hook, so a warmed prefix can differ from the next Responses Lite request. Custom routes do not enable encrypted compaction.

## PCC: Keep cache warm

Roam only refreshes a prompt cache while the stored conversation starts with the exact messages it sent. PCC edits the system messages in `GenerationTask.beforeRequest`: it hides tools that belong in cells, removes the native Code Mode section and tailors tool descriptions. The two never match, so **Keep cache warm** has no effect for models in PCC scope, even with execution off. Normal prompt caching still works. Only models with a published cache lifetime are affected: Anthropic, Radius and GitHub Copilot in Roam 1.11.

A tool wrapper could hide tools before Roam stores them, but it applies to every conversation in the worker. A subagent without `exec` would lose `read` and `bash`.

**Needed:** a way to choose the offered tools per request before the system entry is stored, or a warming check that compares the request after `beforeRequest`.

## Provider: encrypted compaction and Kept user messages

**Not ported yet.** Codex V2, Both and the Kept user messages budget are missing.

Durable's `CompactionTask.beforeCompact` accepts only a text summary and picks the recent entries to keep first. That does not rule the feature out: the provider builds the final Codex request itself. It could store the encrypted checkpoint in its own document, put a marker in the summary and swap the checkpoint and kept user messages back in before sending. Another provider would see only the text around the marker, as with the TUI's encrypted-only checkpoints.

**To decide:** what other models should read in place of a V2 checkpoint, and how the budget combines with the entries Roam keeps.

## Provider: idle keepalive and prewarming

Both work as in the TUI, over the same bundled transport. Each turn's first request is prewarmed. Idle refreshes use a separate WebSocket, so the conversation keeps its continuation.

Two differences: a Roam server never closes, so Astra, Sol and Terra refreshes stop after 240 minutes without a reply, and a failed refresh ends them. Restarting the worker ends them too. Only the main conversation is refreshed.

## Comms: rollover, sharing and activation

- **New context.** Conversation carries dialogue from the checkpoint round. Full also carries completed tool groups. Both use bounded text excerpts. Images, attachments and native tool messages are not replayed. The original transcript remains available. Exact replay needs a handoff that accepts native message groups and attachment references.
- **Rollover controls.** Roam maps the old `newWindowRequests: "pi-limits"` setting to Off. **Normal compaction** controls manual and threshold summaries, not `new_context`. Idle rollover uses a timer after an answered run with a fresh checkpoint. It can run before the next input, unlike the TUI’s input-time check.
- **Sharing.** Notes are local by default. Enable **Share subagent context** to let the main agent and active named subagents read each other’s Notes and history. Writes remain local. Roam has no remote Notes backend or remote session lookup.
- **History.** Ranked search returns up to 20 hits from before the current window. A role or tool filter, a peer search or a conversation without a previous window uses paged literal search instead. Lists are newest first, so there is no `recent_first`. Use `before` with an item ID instead of the TUI’s window listing.
- **Board.** Each session has one board, so there is no `board` argument or list of boards. Busy subscribers receive previews before the next model request. If that run ends first, the next run gets the queued thread IDs. Roam does not scan all past subscriptions for unread posts.
- **Activation.** Roam does not implement the TUI's Notes model whitelist, role switching or Pi-specific eligibility checks. These are product differences, not established hook limitations.

## Comms: nested `new_context` in Code and Notebook

`tools.new_context()` works inside a PCC cell on both hosts but is not listed there. Durable drops a nested call's `control`, so Comms returns the handoff in the result's `details`. PCC ends the cell and hands off from its own `exec` or `wait` call. The cell's pending calls finish first. With `resume: false` the cell continues and the rollover waits for the final answer.

The checkpoint must come from the same cell or the preceding round, and a refused notes write in the same cell blocks the rollover. Two limits differ from the TUI: a notes call with invalid arguments never reaches Comms, so it does not block, and a checkpoint saved more than one `wait` earlier must be saved again.

Roam's native Code Mode cannot pass a handoff on. Comms refuses the call there and tells the agent to call `new_context` directly.

## Other host differences

- **Voice:** Ask publishes wait and handoff notices to optional `VoicePrompts` listeners. Roam 1.11 has no built-in Live Voice receiver to speak them. The TUI Browser’s voice-only setting controls startup, not spoken notices.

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
