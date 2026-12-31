# Codex provider sync checklist

Compare the released Pi provider with OpenAI Codex before changing the adapter. Keep this file current by replacing superseded guidance. Git holds the version history.

## Reference points

Transport recovery last checked on 2026-12-29. Each revision covers only the area named below.

| Area                       | Reference                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pi SDK and stock transport | Published Pi `1.12.0`, `pi-ai/dist/api/openai-codex-responses.js` and `pi-coding-agent/dist/core/sdk.js`                                                                                                                                                                                                                                                                                                                                                                                                              |
| Reset credits              | Codex [`137c8858bf`](https://github.com/openai/codex/blob/137c8858bf/codex-rs/app-server/tests/suite/v2/rate_limit_reset_credits.rs) forwards a selected `credit_id` and maps its idempotency key to `redeem_request_id`. Pi adds opt-in deadline scheduling and derives the key from the account and credit, independent of host.                                                                                                                                                                                    |
| Startup prewarming         | Codex [`d6c8ee3f93`](https://github.com/openai/codex/tree/d6c8ee3f93/codex-rs), `core/src/session/startup_prewarm.rs`. [#67074](https://github.com/openai/codex/pull/67074) lets a turn claim an in-flight handshake and skip an uncommitted empty warmup. Stock Pi connects on request. Our opt-in startup path opens only the socket for up to 2 minutes. The first prompt can claim it mid-handshake. Ordinary non-generating warmup still uses the exact request after Pi finishes all prompt and provider hooks. |
| Models and audio           | Codex [`47d18eb490`](https://github.com/openai/codex/tree/47d18eb490/codex-rs), `models-manager/models.json`, `core/src/compact_audio.rs` and its retry module                                                                                                                                                                                                                                                                                                                                                        |
| Persistent                 | Codex [`rust-v0.177.1`](https://github.com/openai/codex/tree/rust-v0.177.1/codex-rs) at `68bee04c62`, `protocol/src/openai_models/reasoning_effort.rs`, `core/src/session/time_reminder.rs`, `core/src/context/world_state/persistent_mode.rs` and `core/src/tools/handlers/sleep.rs`                                                                                                                                                                                                                                 |
| Transport recovery         | Codex [`rust-v0.180.0`](https://github.com/openai/codex/tree/rust-v0.180.0/codex-rs) and [`cfbdbdcc4a`](https://github.com/openai/codex/tree/cfbdbdcc4a/codex-rs), `http-client/src/retry_after.rs`, `core/src/responses_retry.rs`, `protocol/src/error.rs`, `codex-api/src/{api_bridge,sse/responses_error,endpoint/responses_websocket}.rs`                                                                                                                                                                         |

On each sync, compare [our provider](src/providers/openai-codex-custom-provider.ts) with stock Pi for request shape, headers, reasoning, service tiers, retries and stream termination. Check the relevant Codex changes since the corresponding revision. Only adopt behaviour that Pi can support.

## Models and reasoning

- Identify Codex by backend. Renamed `openai-codex-responses` providers retain Codex transport and account isolation. Custom `openai-responses` routes opt into Codex features and Responses Lite separately.
- Compare the authenticated Codex catalogue with Pi's model entries and the [Lite allowlist](../../../shared/codex-provider/transport/openai-codex/responses-lite-model.ts). Check `use_responses_lite`, live effort updates, supported levels, context limits and tier pricing. Pi does not expose every flag. Avoid a startup catalogue fetch just to select Lite.
- GPT-6.3 Astra defaults to 272k context in Codex, with an 872k maximum. Preserve explicit Pi window overrides. Use Fast rather than Ultrafast. Pi's selector ends at Max. Codex Ultra includes delegation policy.
- Only offer Off when the model advertises it. On models with live effort updates, preserve the initial request effort and replay changes in chronological order. Do not also apply Pi's reasoning replay.
- Pi counts reasoning drops by transformation and displays each distinct reason once. Unlike stock Pi, [stream completion](../../../shared/codex-provider/transport/openai-responses/stream/completion.ts) saves only the type for each removal and the first occurrence of each reason. Aggregating entries would undercount drops.

### Persistent on GPT-6.3 Astra

`/persistent` overrides the effective Codex effort with `disabled` without changing Pi's selector. The selection follows the session branch. Switching models pauses it. Forks and new sessions start with it off.

Keep Pi's standing prompt. Append the working instructions, deadline and changed UTC minutes as developer history. Restore missing instructions after a context cut. The 24-hour budget renews on the first inference after 12 hours of continued work. This is guidance for the model, not a process timeout.

Pi handles `sleep` locally for up to 12 hours. Accepted input and cancellation interrupt it. The ChatGPT Codex endpoint does not accept the public Responses API's hosted clock. A final answer ends the turn.

## Request and replay

Put nonempty base instructions in a leading developer input item. Do not insert a fallback prompt. Keep later instructions and tool additions in transcript order. Put Codex's `tool_update_hint` ([wording](https://github.com/openai/codex/blob/main/codex-rs/prompts/src/model_messages/incremental_tools.rs)) before each later `additional_tools` item. Without it, GPT-6.3 Astra can take the addition for its whole tool set, for example when Persistent adds `sleep`. The ChatGPT route rejects `max_output_tokens`, including on branch summaries.

| Field                 | Standard Responses | Responses Lite                                                          |
| --------------------- | ------------------ | ----------------------------------------------------------------------- |
| Tools                 | Flat               | Namespace input before base instructions, default namespace `functions` |
| `reasoning.context`   | Omitted            | `all_turns`                                                             |
| `parallel_tool_calls` | Enabled            | Disabled, required by the backend                                       |

Lite uses `x-openai-internal-codex-responses-lite: true` on HTTP and `ws_request_header_x_openai_internal_codex_responses_lite: "true"` in WebSocket `client_metadata`. Check Codex's request builder and `tools/src/responses_api.rs` before changing either shape.

- Preserve call IDs, item IDs, explicit namespaces and completed call status through streaming, full replay and compaction. Pi dispatches by a unique flat name. For example, `web__run` maps to namespace `web` and name `run`. The backend may omit the default namespace on return.
- Check function and custom tool outputs, including mixed content. Reject incomplete or ambiguous calls before execution. Forward raw events to Pi's observer before normalisation. Observer errors must not restart generation.
- Use Pi's User-Agent formatter for explicit mode or version settings. Keep `originator: codex_cli_rs`, session and thread identity, and per-turn `x-codex-turn-state`. Respect model and request header overrides. Preserve final reasoning ciphertext and aggregate usage when excluding redundant stream fields.
- Send parent and subagent metadata only for a bound Agent Relationship. Do not invent Codex installation, rollout, sandbox or telemetry identifiers.

### Media

Prepare Lite images after Pi's payload hooks. Limit the longest side to 6,000 pixels and the image to 10,000 tiles of 32 × 32 pixels. Leave saved originals intact.

Pi's user and tool content types carry text and images. Only advertise audio on streams the provider owns. Tools store clips and positions in `details.codexAudio`. Project them to `input_audio` for generation and native compaction without putting base64 in prompt text.

Pi Live Voice keeps user recordings on the Pi host. Resolve its draft markers only in user messages to GPT-6.3 Astra on Codex. Check clip sizes before reading the recordings. Restore the markers in the retained V2 window by occurrence, since distinct clips can have identical audio. An expired marker must not recover audio from a previous request.

Pi lacks Codex history sequence numbers. Use assistant answers and tool calls to distinguish previously sampled clips from new recordings. Only a combined-size rejection before output can trigger up to three retries with less historical audio. Resend the revised history without a WebSocket continuation.

**Intentional difference from [Codex](https://github.com/openai/codex/blob/42a0f2f3ca/codex-rs/core/src/compact_audio.rs):** ordinary turns favour recent clips, but V2 compaction removes the newest eligible clips first to preserve a longer cacheable prefix. Apply that order to both the 64 MiB decoded budget and retries. Protect unsampled recordings, keep encrypted reasoning before the first removal and build the retained window from the accepted input.

## WebSockets and prompt caching

- Honour Pi's transport selection. Plain WebSocket does not imply cached continuation. Once Pi admits a user prompt, a cold session can open an isolated WebSocket while hooks run. Revalidate the endpoint, credentials, account, proxy and headers (including session affinity) before handoff. Warm up with `generate: false` only from the final prepared request.
- For `previous_response_id`, compare request settings, including model and top-level reasoning, then the prior input and raw completed output items. [Continuation matching](../../../shared/codex-provider/transport/openai-codex/websocket-continuation.ts) handles transport metadata, equivalent serialisations and pending tool outputs. A socket loss requires a full request but does not erase canonical history. Tree navigation resets the baseline.
- Keep `prompt_cache_key` stable within a session. A bound relationship can share affinity on cached turns and native checkpoints, not one-off summaries. `cacheRetention: "none"` suppresses implicit affinity, prewarm and continuation without disturbing an existing cached session.
- Opt-in generated keepalive uses an isolated socket and the last finalised request prefix, without appending the latest assistant output. It must never advance the main continuation.
- `interrupt_on_cancel` is off by default in both Codex revisions above. Check `features/src/lib.rs` on sync. Cancellation discards the active connection. Interrupt support alone does not imply socket reuse.

### Retry and fallback

Use the transport idle limit (normally five minutes) through HTTP setup and error-body reads, and while waiting for stream events. SSE comments don't count as events. Don't shorten the wait when a tool proposal starts or finishes.

Once the host sees a tool proposal, never retry inside that response or switch transports. The provider discards the proposed calls. Only the host can start a fresh attempt. Pi checks the error wording as well as its retry settings and budget. Keep `Connection lost` for an expired connection and a recognised overload message for transient overloads. Do not forward instructions to create a WebSocket.

Stock Pi has a dedicated retry for a WebSocket that expires before a response starts. Its default SSE retry count is zero. The adapter follows [Codex recovery policy](../../../shared/codex-provider/transport/openai-codex/transport/recovery-budget.ts):

- Separate HTTP request retries from stream retries. Allow up to four request retries for eligible transport failures and HTTP 5xx, not 429. Stream retries default to five, capped at 100. Required V2 uses the stream budget. Cap optional or unidentified compaction at two retries.
- On confirmed connection failures, wait 5, 10, 20, 40 and then 60 seconds between attempts until connectivity returns or the caller cancels. Only do this for cancellable responses and known required compaction with retries enabled. Never infer a connection failure from error text, a stalled stream or a dropped socket.
- Read `Retry-After`, not `retry-after-ms`. Ignore malformed dates and overflowing delays. Convert valid advice to a monotonic deadline before running hooks. Wait until that deadline for an allowed retry unless cancelled. There is no separate elapsed time budget.
- Honour a supplied `maxRetryDelayMs`. Zero disables the limit. Terminal Pi passes `retry.provider.maxRetryDelayMs`, including its default of `60000`. The provider cannot tell that default from a one-minute limit chosen by the user. Roam normally supplies no limit. In that case follow Codex and do not impose one.
- Apply the stream policy after HTTP request retries. A raw 5xx can exhaust those retries before its body is classified. At the stream layer, retry `server_is_overloaded`, `policy_capacity_unavailable` and non-quota HTTP 429 only with `Retry-After`. Without it, stop without switching transports. Check handshake rejections and wrapped error frames too.
- For `slow_down` and statusless `rate_limit_exceeded`, prefer headers, then message advice, then exponential backoff starting at 200 ms with jitter.
- After retryable WebSocket failures exhaust the limit, start the SSE cooldown at the greater of five minutes and `Retry-After`. Wait out server advice before sending over SSE. Only the remaining cooldown applies afterwards.
- HTTP 426, exceeding the connection's advertised UTF-8 send limit, or a 1009 close before the first text frame selects SSE for the rest of the session. Never replay a size close after output starts.
- A refused wait or exhausted retry budget with an active server cooldown must stay final. For a refused wait, show the requested delay, the limit and when to try again. Avoid wording that triggers an earlier host retry.

## Native compaction

Pi owns compaction timing, the checkpoint entry and fallback summarisation. Use the active Codex or compatible Responses stream with raw output items for V2. Check `core/src/compact_remote_v2*.rs` against [the V2 client](src/adapter/compaction/remote-v2-client.ts).

1. Apply context projections first. Start with the full active transcript. Later checkpoints use the prior opaque item and its surviving tail. Remove orphan outputs and trim only a contiguous tail.
2. Preserve effective instructions, tools, cache affinity, reasoning, tier and text options. Merge the `remote_compaction_v2` feature header and append `compaction_trigger` last.
3. Require a completed stream with exactly one canonical encrypted compaction item. Retain the newest real user messages within the configured token budget (64k by default). Exclude injected context from that allowance.
4. Clear continuation after success. Check replay through a second compaction and a model transition.

Pi converts custom messages to user messages. For compaction only, [request provenance](../../../shared/codex-provider/transport/request-provenance.ts) tracks transient text from the context hook through serialization. If the evidence is lost, compare the entire item. Never infer origin from text or relax live continuation checks.

## Verification after a material sync

Use OpenAI Codex OAuth for live checks. Cover Standard and Lite requests over SSE and cached WebSockets. Exercise a nested call, a yielded cell resumed through `wait`, media limits, native compaction, reconnect and prewarm followed by continuation. Check Persistent on and off across resume and interruption when touching Astra.

Inspect returned headers and wire captures for routing and continuation. Compare reported `cached_tokens` before and after changing the active tool set. Neither a successful request nor a local capture proves a cache hit.

## Related owners

- Conversion: [executor](../codex-conversion/src/tools/exec/rust/UPSTREAM) and [apply-patch](../../../shared/codex-conversion/patch/LICENSE.md).
- Client-executed tools: [web search](../codex-web-run/UPSTREAM_SYNC.md) and [image generation](../codex-imagegen/UPSTREAM_SYNC.md). The wider Responses API's hosted tool list does not define Codex support.
