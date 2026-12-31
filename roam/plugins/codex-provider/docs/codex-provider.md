# Howaboua Codex Provider

Connects OpenAI ChatGPT Plus/Pro (Codex OAuth) or OpenAI API key accounts as a `howaboua.openai-responses.provider` model provider in Roam, with fast-mode tiers, verbosity controls, cache keepalive, compaction policy, Responses Lite framing, and quota reset tracking.

## Configuration and overrides

- **Provider (`howaboua.openai-responses.provider`)**: created and configured by people (`editor` and above) with either a direct sign-in or a linked native provider. Stores mode (`"codex"` or `"direct"`), request options (`verbosity`, `verbosityScope`, `fast`, `daybreak`, `codexFeatures`, `proxyResponsesLite`, `keepalive`, `compaction`, `cacheDiagnostics`), and quota reset settings.
- **Fast mode**: the bolt and `/fast` save a session choice for the selected account without creating a settings entry. `/fast default` clears it. The nearest **Codex Fast mode overrides** (`howaboua.openai-responses.fast-mode`) rules then apply, falling back to the account’s per-family defaults.
- **Other providers (`howaboua.openai-responses.custom-routes`)**: opts selected OpenAI-compatible models from other providers into Codex features.

## Agent tools

- `howaboua__openai_responses__provider__status`: read-only inspection of a session-accessible Codex provider's non-secret status (`mode`, `status`, `linked`, `options`, `resets`, `quota`, `effectiveFastTier`, `fastOverrideActive`).
  - Optional arguments: `provider` (defaults to the current conversation's Codex provider or the sole accessible provider), `model` (defaults to the conversation's model for computing `effectiveFastTier`), and `refreshQuota` (`false`/omitted reads the server's cached quota snapshot without making upstream API calls; `true` refreshes live quota only for signed-in non-native Codex subscriptions).

## Sharing and security boundaries

- Agents only receive non-secret status data; credentials, OAuth tokens, and sign-in hashes never cross the status boundary.
- Server-side status checks verify that the calling session's worker holds `route` access on the requested provider before reading any state.
- Sharing a place that includes a connected provider (or sharing the provider Thing itself) shares the underlying ChatGPT subscription or OpenAI API billing and quota with people and agents in that place.
- Changing provider settings or creating a `howaboua.openai-responses.fast-mode` override remains human-approved (`editor` and above); agents can request a prefilled Fast mode override via `pi__things__workspace__request({ kind: "howaboua.openai-responses.fast-mode", prefill: { input: { rules } } })`.
