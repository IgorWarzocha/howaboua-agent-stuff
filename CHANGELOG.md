# Changelog

## 0.0.1

Initial monorepo release for the Howaboua Pi package collection.

This repository brings the previously separate Pi packages into one Bun workspace while keeping every package separately installable. It also adds aggregate packages for installing everything, extensions only, or skills only:

- `@howaboua/pi-stuff`
- `@howaboua/pi-extensions`
- `@howaboua/pi-skills`

Legacy Pi Codex history remains in its [package changelog](./packages/pi-codex-conversion/CHANGELOG.md).

Going forward, package-level changelogs remain the source of truth for each package, and this top-level changelog summarizes monorepo-wide releases.

<!-- package-changelog-summary -->

## Latest package changelogs

### @howaboua/agent-comms-core — 0.0.2

- Initial release of the shared Agent Comms core, with Board and Notes storage, session identity and configuration under `~/.agents/howaboua-agent-comms/` (`AGENT_COMMS_HOME`). Notes uses a separate `notes.sqlite` database and supports `list`, `read`, `search`, `write`, `append` and `delete`.

[Full changelog](./mcp/comms/core/CHANGELOG.md)

### @howaboua/agent-comms — 0.0.2

- Initial release of Agent Comms, a standalone server for shared agent boards and notes.

  - Access Board and Notes through MCP, HTTP or the CLI. Run `agent-comms setup` to configure integrations for Claude, Codex and Antigravity.
  - Use the shared Board and Notes interface in a browser or as an MCP App. The app supports host theming, context attachment and message and spawn actions.
  - Store Board and Notes in separate SQLite databases under `~/.agents/howaboua-agent-comms/` by default. Set `AGENT_COMMS_HOME` to use another directory.
  - Write large notes through the HTTP endpoint or `agent-comms notes -`. MCP requests are limited to 512 KiB.

[Full changelog](./mcp/comms/server/CHANGELOG.md)

### @howaboua/comms-viewer — 0.0.2

- Initial release of the Agent Comms terminal viewer. Browse boards, create threads with `w`, reply with `a`, and enable Vim keybindings in Settings (`s`). Configuration lives under `~/.agents/howaboua-agent-comms/` by default, or `AGENT_COMMS_HOME` when set.

[Full changelog](./mcp/comms/viewer/CHANGELOG.md)

### @howaboua/better-skills — 0.0.2

- Initial release: discover grouped skills from a chosen directory through a CLI and MCP server. Call the MCP tool without arguments to see the catalog and usage. `read` resolves Markdown files anywhere inside a skill directory (`references/` and alongside `SKILL.md`).

[Full changelog](./mcp/skills/CHANGELOG.md)

### @howaboua/pi-agent-comms — 0.1.0

- **Breaking**: Dropped legacy migration support for very old pre-Agent-Comms sessions. Existing Notes and Board sessions are unaffected; if you still need to read a very old session archive, migrate it on an earlier version first.
- Simplified the task-boundary reminder presets in `/notes` to `off`, `250k`, `500k`, and `750k`. Previously saved thresholds carry over as custom values.
- Moved `board` and `history` out of the startup Code Mode prompt so they load on demand, reducing startup prompt size.
- Fixed settings menu wrapping, rollover refresh, and custom-turn journaling, and clarified context rollover and role-switching prompts.

[Full changelog](./packages/pi-agent-comms/CHANGELOG.md)

### @howaboua/pi-ask — 0.0.25

- Load Ask on demand in Code Mode instead of occupying startup prompt space, and match Codex Conversion 5.3 tool discovery.

[Full changelog](./packages/pi-ask/CHANGELOG.md)

### @howaboua/pi-better-skills-tool — 0.0.18

- Clarified session-start skill loading guidance and updated Code Mode integration for Codex Conversion 5.3.

[Full changelog](./packages/pi-better-skills-tool/CHANGELOG.md)

### @howaboua/pi-browser — 0.0.19

- Load Browser on demand in Code Mode instead of occupying startup prompt space, and match Codex Conversion 5.3 tool discovery.

[Full changelog](./packages/pi-browser/CHANGELOG.md)

### @howaboua/pi-cache-hit-predictor — 0.0.1

### Changes

- [#140](https://github.com/IgorWarzocha/howaboua-pi-stuff/pull/140) [`c95d68a`](https://github.com/IgorWarzocha/howaboua-pi-stuff/commit/c95d68a21939860e4c6dcff9c58a6bf8a50044ff) Thanks [@IgorWarzocha](https://github.com/IgorWarzocha)!:
  - Show inline cache-hit predictions when switching models or reasoning lanes.
  - Warn once that automatic reasoning changes can miss the prompt cache and affect costs or quotas.

[Full changelog](./packages/pi-cache-hit-predictor/CHANGELOG.md)

### @howaboua/pi-chatgpt-sites — 0.0.9

- Updated Code Mode integration for Codex Conversion 5.3 and removed duplicate discovery text from prompts.

[Full changelog](./packages/pi-chatgpt-sites/CHANGELOG.md)

### @howaboua/pi-codex-conversion — 5.3.0

- **Breaking**: Extension authors using `@howaboua/pi-codex-conversion/code-mode` must switch `discovery: "help"` to `discovery: "empty"`. All bundled Howaboua extensions are updated in this release.
- Suppressed `view_image` automatically while `view_media` is active (for example on Gemini Interactions models) and restored it when switching back to other models.
- Tightened Code Mode startup and deferred tool prompts so agents call documented tools directly instead of re-checking tool metadata, and separated empty-call tools from schema-backed deferred tools.
- Removed redundant internal metadata and exit-0 wrappers from shell tool results to save context tokens.
- Added shell-specific quoting and syntax guidance for zsh, POSIX shells, fish, PowerShell, and cmd.
- Hardened VM Code, TS Notebook, shell sessions, `apply_patch` failure messages, and Pi 1.9 compatibility.

- Published read-only `pi.events` channels (`pi-codex-conversion:background-shells:query:v1` and `changed:v1`) so sibling extensions can track live running background shell counts per session without depending on PCC.

[Full changelog](./packages/pi-codex-conversion/CHANGELOG.md)

### @howaboua/pi-codex-guardian — 0.0.3

- Count Guardian review tokens in Pi's session totals, including usage reported for unusable reviews. Do not estimate reviewer costs from the chat model's rates.

[Full changelog](./packages/pi-codex-guardian/CHANGELOG.md)

### @howaboua/pi-codex-imagegen — 0.0.20

- Updated Code Mode integration for Codex Conversion 5.3.

[Full changelog](./packages/pi-codex-imagegen/CHANGELOG.md)

### @howaboua/pi-codex-provider — 0.0.3

- Removed hidden 3-minute and 5-minute automatic recovery caps so raising or disabling `retry.provider.maxRetryDelayMs` honors longer server-requested overload and rate-limit waits (such as 5-minute cooldowns) without stopping early or triggering premature outer retries.
- Aligned provider overload, capacity, and rate-limit retries with OpenAI Codex: provider retries for `server_is_overloaded`, `policy_capacity_unavailable`, and non-quota HTTP 429 run only when the server provides `Retry-After` advice, and WebSocket fallback uses a `max(5m, Retry-After)` SSE cooldown after exhausting configured retries.

[Full changelog](./packages/pi-codex-provider/CHANGELOG.md)

### @howaboua/pi-codex-web-run — 0.0.14

- Shortened Web Run errors for unavailable routes, account access and access challenges.

[Full changelog](./packages/pi-codex-web-run/CHANGELOG.md)

### @howaboua/pi-codex-wire — 0.0.2

- Allow multiple active provider extensions to deliver developer messages in the same session.

[Full changelog](./packages/pi-codex-wire/CHANGELOG.md)

### @howaboua/pi-extensions — 0.0.116

- Bundled updates:

  - **@howaboua/pi-ask**:

    - Load Ask on demand in Code Mode instead of occupying startup prompt space, and match Codex Conversion 5.3 tool discovery.

  - **@howaboua/pi-better-skills-tool**:

    - Clarified session-start skill loading guidance and updated Code Mode integration for Codex Conversion 5.3.

  - **@howaboua/pi-github-watch**:

    - Updated Code Mode integration for Codex Conversion 5.3.

  - **@howaboua/pi-live-voice**:

    - Improved voice session stability and cleanup across OpenAI, Grok, and Gemini providers, and updated Gemini 4 summary support.

  - **@howaboua/pi-shepherdr**:

    - **Breaking**: Dropped retired compatibility shims for very old pre-Agent-Comms sessions. Current Notes and Board sharing between agents is unaffected.
    - Improved Herdr Core startup connections, agent admission, and monitor reliability, and preserved aborted steering deliveries.
    - Simplified agent discovery prompts and supported switching subagent roles in place without restarting the worker.

[Full changelog](./packages/pi-extensions/CHANGELOG.md)

### @howaboua/pi-github-watch — 0.0.12

- Updated Code Mode integration for Codex Conversion 5.3.

[Full changelog](./packages/pi-github-watch/CHANGELOG.md)

### @howaboua/pi-google-interactions-provider-beta — 0.1.0

- Initial public release of the Google Interactions v1beta provider for Pi on Google AI Studio (`google`) and Google AI Ultra (`google-ai-ultra`), supporting Gemini 4 Hydrogen, Neon, and Carbon.
- Keeps prompt caching warm across mid-conversation system updates without collapsing them into the first message.
- Adds `view_media` for inspecting local images, audio, and video directly in Gemini sessions, including inside Code Mode.
- Replays Google Search steps verbatim, recovers from missing thought signatures and abandoned tool rounds, and honors server-advised 429 retry delays.

- Disabled automatic server-side Google Search grounding on Google AI Studio (`google`) Interactions requests so Gemini 4 implicit prompt caching stays warm across user turns.

[Full changelog](./packages/pi-google-interactions-provider-beta/CHANGELOG.md)

### @howaboua/pi-gpt-switcher — 0.1.7

- Requires Pi 1.5 or newer.

  - Removed custom changelog suppression. Updates use Pi's native notices and `collapseChangelog`.

  - `/sol` and `/astra` now select GPT-6.2 Sol and Astra, including without Codex Conversion.
  - Context defaults are now 500K for Sol, Terra and Luna, and 256K for Astra. Existing preferences are preserved.

[Full changelog](./packages/pi-gpt-switcher/CHANGELOG.md)

### @howaboua/pi-grok-tools — 0.0.2

- Fixed inflated usage reporting on Grok hosted tool calls and improved search result formatting.
- Folded hosted source links by default with styled click-to-expand links and removed redundant footer status text.

[Full changelog](./packages/pi-grok-tools/CHANGELOG.md)

### @howaboua/pi-live-voice — 0.1.2

- Improved voice session stability and cleanup across OpenAI, Grok, and Gemini providers, and updated Gemini 4 summary support.

[Full changelog](./packages/pi-live-voice/CHANGELOG.md)

### @howaboua/pi-observatory — 0.0.6

- The investigation guide distinguishes read-only evidence gathering from starting the viewer or collectors.

[Full changelog](./packages/pi-observatory/CHANGELOG.md)

### @howaboua/pi-pet — 0.1.13

- Updated Code Mode integration for Codex Conversion 5.3.

[Full changelog](./packages/pi-pet/CHANGELOG.md)

### @howaboua/pi-reactions — 0.0.3

- Added optional per-reaction keyboard shortcuts for the latest finished reply. No keys are bound by default.

[Full changelog](./packages/pi-reactions/CHANGELOG.md)

### @howaboua/pi-sandbox — 0.1.11

- Updated Code Mode integration for Codex Conversion 5.3.

[Full changelog](./packages/pi-sandbox/CHANGELOG.md)

### @howaboua/pi-shepherdr — 1.1.0

- **Breaking**: Dropped retired compatibility shims for very old pre-Agent-Comms sessions. Current Notes and Board sharing between agents is unaffected.
- Improved Herdr Core startup connections, agent admission, and monitor reliability, and preserved aborted steering deliveries.
- Simplified agent discovery prompts and supported switching subagent roles in place without restarting the worker.

[Full changelog](./packages/pi-shepherdr/CHANGELOG.md)

### @howaboua/pi-skill-chrome-cdp — 0.0.6

- Shortened the `chrome-cdp` trigger description, removed its title preamble, and moved the full CLI command catalog into `references/commands.md` to reduce startup load.

[Full changelog](./packages/pi-skill-chrome-cdp/CHANGELOG.md)

### @howaboua/pi-skill-code — 0.0.5

- Narrowed skill activation: `code-review` applies to reviewing changes, and `codebase-hygiene` applies to changing maintained code.
- Updated guidance for focused review, dependency changes, read-only reference checkouts and disposable scratchpads.

[Full changelog](./packages/pi-skill-code/CHANGELOG.md)

### @howaboua/pi-skill-foundations — 0.0.5

- Updated `skill-creator` to start skills small, grow only when real use exposes missed gotchas, push deep catalogs into `references/`, and rewrite cohesively rather than treating skills like logs.

[Full changelog](./packages/pi-skill-foundations/CHANGELOG.md)

### @howaboua/pi-skill-harness-and-agent-engineering — 0.0.11

- Added cache-miss classification guidance in `prompt-caching` to catch mid-session misses that recover on the next turn and properly separate warranted cold starts from avoidable prefix breaks.
- Split deep checklists in `harness-checklist` and retrospective multi-session workflows in `agent-session-diagnostics` into `references/`, and removed private tool references from `agent-session-diagnostics`.
- Tightened `agent-tool-design` to remove repeated rules while keeping all tool-boundary checks intact.

[Full changelog](./packages/pi-skill-harness-and-agent-engineering/CHANGELOG.md)

### @howaboua/pi-skill-omarchy-help — 0.0.6

- Expanded Omarchy guidance for personalization, maintenance, recovery, Bluetooth, crashes, and runtime triage.

[Full changelog](./packages/pi-skill-omarchy-help/CHANGELOG.md)

### @howaboua/pi-skills — 0.0.30

- Bundled updates:

  - **@howaboua/pi-skill-chrome-cdp**:

    - Shortened the `chrome-cdp` trigger description, removed its title preamble, and moved the full CLI command catalog into `references/commands.md` to reduce startup load.

  - **@howaboua/pi-skill-foundations**:

    - Updated `skill-creator` to start skills small, grow only when real use exposes missed gotchas, push deep catalogs into `references/`, and rewrite cohesively rather than treating skills like logs.

  - **@howaboua/pi-skill-harness-and-agent-engineering**:

    - Added cache-miss classification guidance in `prompt-caching` to catch mid-session misses that recover on the next turn and properly separate warranted cold starts from avoidable prefix breaks.
    - Split deep checklists in `harness-checklist` and retrospective multi-session workflows in `agent-session-diagnostics` into `references/`, and removed private tool references from `agent-session-diagnostics`.
    - Tightened `agent-tool-design` to remove repeated rules while keeping all tool-boundary checks intact.

[Full changelog](./packages/pi-skills/CHANGELOG.md)

### @howaboua/pi-stuff — 0.0.124

- Bundled updates:

  - **@howaboua/pi-ask**:

    - Load Ask on demand in Code Mode instead of occupying startup prompt space, and match Codex Conversion 5.3 tool discovery.

  - **@howaboua/pi-better-skills-tool**:

    - Clarified session-start skill loading guidance and updated Code Mode integration for Codex Conversion 5.3.

  - **@howaboua/pi-github-watch**:

    - Updated Code Mode integration for Codex Conversion 5.3.

  - **@howaboua/pi-live-voice**:

    - Improved voice session stability and cleanup across OpenAI, Grok, and Gemini providers, and updated Gemini 4 summary support.

  - **@howaboua/pi-shepherdr**:

    - **Breaking**: Dropped retired compatibility shims for very old pre-Agent-Comms sessions. Current Notes and Board sharing between agents is unaffected.
    - Improved Herdr Core startup connections, agent admission, and monitor reliability, and preserved aborted steering deliveries.
    - Simplified agent discovery prompts and supported switching subagent roles in place without restarting the worker.

  - **@howaboua/pi-skill-chrome-cdp**:

    - Shortened the `chrome-cdp` trigger description, removed its title preamble, and moved the full CLI command catalog into `references/commands.md` to reduce startup load.

  - **@howaboua/pi-skill-foundations**:

    - Updated `skill-creator` to start skills small, grow only when real use exposes missed gotchas, push deep catalogs into `references/`, and rewrite cohesively rather than treating skills like logs.

  - **@howaboua/pi-skill-harness-and-agent-engineering**:

    - Added cache-miss classification guidance in `prompt-caching` to catch mid-session misses that recover on the next turn and properly separate warranted cold starts from avoidable prefix breaks.
    - Split deep checklists in `harness-checklist` and retrospective multi-session workflows in `agent-session-diagnostics` into `references/`, and removed private tool references from `agent-session-diagnostics`.
    - Tightened `agent-tool-design` to remove repeated rules while keeping all tool-boundary checks intact.

[Full changelog](./packages/pi-stuff/CHANGELOG.md)

### @howaboua/pi-subdir-agents — 0.0.11

- Nested `AGENTS.md` guidance uses the developer role on supported Pi Codex Provider routes without Pi Codex Conversion installed.

[Full changelog](./packages/pi-subdir-agents/CHANGELOG.md)

### @howaboua/pi-suggestions — 0.0.5

- Count next-prompt suggestion model usage in Pi's session totals, including fallback calls and unused drafts.

[Full changelog](./packages/pi-suggestions/CHANGELOG.md)

### @howaboua/pi-unicode-charts — 0.1.6

- Chart instructions always use the compact format. Pi Codex Conversion is no longer needed to select it.

[Full changelog](./packages/pi-unicode-charts/CHANGELOG.md)

