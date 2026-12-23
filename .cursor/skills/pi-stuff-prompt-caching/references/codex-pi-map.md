Resolve the canonical OpenAI Codex repository and refresh a read-only reference checkout before making parity or divergence claims. Use the repo-relative routes below. Current source and tests win over this map.

## OpenAI Codex

- `codex-rs/core/src/client_common.rs` owns the assembled `Prompt`.
- `codex-rs/core/src/session/turn.rs` builds the next prompt from current history and visible tools.
- `codex-rs/core/src/client.rs` builds Responses requests, derives the prompt-cache key, compares request properties, and decides whether input is a strict extension eligible for `previous_response_id`.
- `codex-rs/core/src/tools/spec_plan.rs` owns the provider-visible tool plan and ordering.
- `codex-rs/core/tests/suite/prompt_caching.rs` and `prompt_cache_key.rs` prove Codex client construction. They do not prove a provider cache hit.
- `codex-rs/core/src/compact.rs` and `session/rollout_reconstruction.rs` own local compaction and resumed history reconstruction.
- `codex-rs/codex-api/src/sse/responses.rs` maps provider cache-read and cache-write usage.

Compare this repository with the relevant current Codex owner when request shape, tool order, keying, continuation invalidators, compaction, or usage accounting changes. Record intentional divergence instead of preserving an obsolete local imitation.

## Pi core

Resolve the installed `@earendil-works/pi-coding-agent` and `pi-ai` versions. Read their current extension, compaction, session, and SDK docs, then trace the corresponding source under `packages/coding-agent/src/core` and `packages/ai/src`.

Confirm the active lifecycle rather than assuming an old hook order. Inspect system-prompt assembly, active tool registration, `before_agent_start`, `context` and `context_with_system` transforms, provider serialization, every `before_provider_request` transform, compaction, replay, and usage normalization.

## Pi Codex Conversion

- `pi/extensions/codex-conversion/src/adapter/activation/runtime-plan.ts` selects toolkit activation, tools and prompt. `execution-mode.ts` picks the cell engine from the runtime.
- `src/extension/events.ts` maps Pi lifecycle hooks to prompt, context and toolkit owners. The toolkit advertises its tool layout through Pi events, without changing provider payloads.

## Pi Codex Provider

Paths below are relative to `pi/extensions/codex-provider/`.

- `src/adapter/provider-policy.ts` selects Codex and configured Responses features independently of toolkit scope.
- `src/extension/transport/runtime.ts` owns prewarm identity and lifecycle. A prewarm request must match the next real request it prepares.
- `src/adapter/provider-request.ts` adapts the final payload for the selected provider features and compaction.
- `../../../shared/codex-provider/transport/openai-codex/request-body.ts` owns the normal Codex request.
- `src/providers/openai-codex/responses-lite.ts` and `../../../shared/codex-provider/responses-lite.ts` own Code Mode's leading developer input and tool layout.
- `src/providers/openai-codex-custom-provider.ts` and, under `../../../shared/codex-provider/transport/openai-codex/`, `websocket-stream.ts`, `session-continuity.ts` and `transport-recovery.ts` own transport, replay baseline, continuation, and fallback.
- `src/adapter/compaction/compaction.ts` owns native compaction orchestration. `src/adapter/replay/` owns canonical replay reconstruction and matching.

The toolkit changes the prompt and tool layout. The provider changes the wire format and continuation policy. Do not claim continuity across a change in layout or format. A ready WebSocket is transport state, not provider cache evidence. Preserve canonical replay item IDs, types, tool pairing, and order after compaction.

- For request-only context, probe both hook orders with identical temporary and persisted user text. Pi can serialize them identically. Verify origin before conversion or fall back. Check the sent prefix, reconstructed history and retained window separately: keep the temporary item on the wire, not as a retained user turn. Deleting or editing the real turn must still invalidate replay.
- For repeated provider diagnostics, measure serialized bytes as history grows. Check the installed Pi notice reader against successive saved messages. Pi counts reasoning removals by array entry, so grouping by reason can suppress a later increase.

## Pi Roam

Roam owns the request loop. `roam/plugins/codex-provider/` shares the transport above. `roam/plugins/codex-conversion/` hides native tools and tailors the prompt before each request, which defeats Roam’s own cache warming (`roam/missing_hooks.md`). Measure prompts with `bun run tokens` in `roam/`.

## Other local cache surfaces

- `shared/google-interactions/transcript.ts` prepares Gemini Interactions replay. Helium, Hydrogen, Neon and Carbon accept chronological `system_input` updates. Check `shared/google-interactions/model.ts` for the routing rules.
- `pi/extensions/agent-comms/src/notes/` owns context-window rollovers, cut boundaries, and task-boundary reminders.
- `pi/extensions/unicode-charts/src/index.ts` appends chart instructions when the session has a UI.
- `pi/extensions/live-voice/src/context-filter.ts` filters provider-visible voice messages in `context`.
- `pi/extensions/subdir-agents/src/core/subdir.ts` appends nested `AGENTS.md` guidance to relevant tool results rather than changing the system prompt.
- `pi/extensions/gpt-switcher` changes model lanes.
- `pi/extensions/cache-hit-predictor/index.ts` predicts reuse and rebuilds around compaction. Its UI is not provider evidence.
- Every active registered tool changes the ordered provider tool surface. Inspect conditional activation and the final serialized vector.

For a cache regression, compare initial, tool-continuation, reconnect, mode-transition, and post-compaction requests as applicable. Separate provider-cache evidence, server continuation, transport prewarm, and UI prediction.
