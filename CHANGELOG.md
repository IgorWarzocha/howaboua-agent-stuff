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

### @howaboua/agent-comms-core — 0.0.3

- Board notifications now reach native Pi agents using the references returned by `list(of="agents")`.

[Full changelog](./mcp/comms/core/CHANGELOG.md)

### @howaboua/agent-comms — 0.0.3

- Updated package dependencies.

[Full changelog](./mcp/comms/server/CHANGELOG.md)

### @howaboua/comms-viewer — 0.0.2

- Initial release of the Agent Comms terminal viewer. Browse boards, create threads with `w`, reply with `a`, and enable Vim keybindings in Settings (`s`). Configuration lives under `~/.agents/howaboua-agent-comms/` by default, or `AGENT_COMMS_HOME` when set.

[Full changelog](./mcp/comms/viewer/CHANGELOG.md)

### @howaboua/better-skills — 0.0.2

- Initial release: discover grouped skills from a chosen directory through a CLI and MCP server. Call the MCP tool without arguments to see the catalog and usage. `read` resolves Markdown files anywhere inside a skill directory (`references/` and alongside `SKILL.md`).

[Full changelog](./mcp/skills/CHANGELOG.md)

### @howaboua/pi-agent-comms — 0.2.1

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  Resuming a session with older Board records no longer aborts prompts when Agent Comms prepares the Board briefing.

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

### @howaboua/pi-chatgpt-sites — 0.0.10

- The npm package now ships minified JavaScript to reduce download size.

  When Git rejects a Site source push because the remote branch has changed, Pi now tells you to reconcile the changes instead of retrying authentication.

  Sites guides now show how to look up action parameters and retry a failed deployment without saving the same version again.

[Full changelog](./packages/pi-chatgpt-sites/CHANGELOG.md)

### @howaboua/pi-codex-conversion — 5.4.2

- Fixed a startup failure in extensions such as Browser and Sandbox when they load the Code Mode adapter outside Pi’s module loader. The npm package now ships minified JavaScript.
- Code Mode now saves previews of large nested tool calls and omits images inspected only inside a cell from saved sessions. Live tools still receive the full results, and images returned by `exec` and `wait` remain available after reopening. [Give your agent this prompt to clean up images in older sessions](https://github.com/IgorWarzocha/howaboua-agent-stuff/blob/main/docs/clean-up-code-mode-images.md).
- In Code mode, `exec` and `wait` can now return early when Pi immediately queues your steering message in an empty queue. The cell and shell commands keep running, and their output stays available. Other nested tools may still need to finish before Pi delivers your message.
- Auto reasoning now recommends low effort for execution and reconnaissance, higher effort when progress stalls, and a return to your minimum once the path is clear.

[Full changelog](./packages/pi-codex-conversion/CHANGELOG.md)

### @howaboua/pi-codex-guardian — 0.0.3

- Count Guardian review tokens in Pi's session totals, including usage reported for unusable reviews. Do not estimate reviewer costs from the chat model's rates.

[Full changelog](./packages/pi-codex-guardian/CHANGELOG.md)

### @howaboua/pi-codex-imagegen — 0.0.20

- Updated Code Mode integration for Codex Conversion 5.3.

[Full changelog](./packages/pi-codex-imagegen/CHANGELOG.md)

### @howaboua/pi-codex-provider — 0.1.2

- The npm package now ships minified JavaScript to reduce download size.

  - GPT-6.3 Astra now receives recordings from Pi Live Voice directly in your message, alongside any typed instructions.
  - When a prompt starts without an open Codex WebSocket, Pi now connects while preparing the prompt. This sends no extra model request.
  - Fixed Codex V2 compaction repeating earlier messages when an extension edits a new prompt or inserts temporary context between messages, including after you resume a session.
  - Fixed Pi compaction failures on Responses Lite models such as GPT-6.2 Sol when summary requests omitted the required reasoning context.
  - Codex V2 compaction now works with Pi’s standard Responses stream on compatible endpoints and keeps the system prompt on both standard and Lite routes.
  - Custom Responses Lite routes now apply model, thinking-level and request settings in Pi’s usual order, including routing and privacy preferences. They also respect Pi’s cache settings for session headers.
  - Codex V2 and Both now offer an 8k token budget for **Kept user messages**. The default remains 64k.
  - Reasoning-drop notices take less space in saved sessions and still report the exact count and distinct reasons.
  - Codex V2 can now reuse the previous request during compaction when it can verify which messages an extension added temporarily.

[Full changelog](./packages/pi-codex-provider/CHANGELOG.md)

### @howaboua/pi-codex-web-run — 0.0.14

- Shortened Web Run errors for unavailable routes, account access and access challenges.

[Full changelog](./packages/pi-codex-web-run/CHANGELOG.md)

### @howaboua/pi-codex-wire — 0.1.0

- Added `@howaboua/pi-codex-wire/audio` for extensions that send audio alongside text and images in Pi tool results.

[Full changelog](./packages/pi-codex-wire/CHANGELOG.md)

### @howaboua/pi-extensions — 0.0.119

- Bundled updates:

  - **@howaboua/pi-github-watch**: GitHub Watch now appears in Code Mode’s tool instructions so agents can follow PR feedback and Actions runs without repeatedly calling the GitHub CLI. Pi loads precompiled, minified JavaScript from npm.
  - **@howaboua/pi-live-voice**:

    Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

    - Added **Native Audio Dictation** to `/live-voice` and the LAN remote. With GPT-6.3 Astra through Pi Codex Provider, dictation can attach recordings to your draft. Other models still receive text.
    - Turn on **Send on finish** to send the recording immediately without sending your draft.
    - Play, transcribe or remove clips before sending. Slow uploads no longer cut into the time available for transcription.
    - Submitted recordings stay on the Pi host for 7 days by default. Change **Keep recordings (days)** to adjust retention.

  - **@howaboua/pi-shepherdr**:

    Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

    - Shepherdr can read saved Board memberships and child routes in sessions that still contain older `/root` references.
    - Shepherdr now directs Pi to use Herdr Core for non-Pi agents, including when a message targets one through `agents`.

[Full changelog](./packages/pi-extensions/CHANGELOG.md)

### @howaboua/pi-github-watch — 0.0.13

- GitHub Watch now appears in Code Mode’s tool instructions so agents can follow PR feedback and Actions runs without repeatedly calling the GitHub CLI. Pi loads precompiled, minified JavaScript from npm.

[Full changelog](./packages/pi-github-watch/CHANGELOG.md)

### @howaboua/pi-google-interactions-provider-beta — 0.1.0

- Initial public release of the Google Interactions v1beta provider for Pi on Google AI Studio (`google`) and Google AI Ultra (`google-ai-ultra`), supporting Gemini 4 Hydrogen, Neon, and Carbon.
- Keeps prompt caching warm across mid-conversation system updates without collapsing them into the first message.
- Adds `view_media` for inspecting local images, audio, and video directly in Gemini sessions, including inside Code Mode.
- Replays Google Search steps verbatim, recovers from missing thought signatures and abandoned tool rounds, and honors server-advised 429 retry delays.

- Disabled automatic server-side Google Search grounding on Google AI Studio (`google`) Interactions requests so Gemini 4 implicit prompt caching stays warm across user turns.

[Full changelog](./packages/pi-google-interactions-provider-beta/CHANGELOG.md)

### @howaboua/pi-gpt-switcher — 0.1.9

- `/sol` and `/astra` now report missing models instead of adding them to a custom Codex catalogue.

[Full changelog](./packages/pi-gpt-switcher/CHANGELOG.md)

### @howaboua/pi-grok-tools — 0.0.2

- Fixed inflated usage reporting on Grok hosted tool calls and improved search result formatting.
- Folded hosted source links by default with styled click-to-expand links and removed redundant footer status text.

[Full changelog](./packages/pi-grok-tools/CHANGELOG.md)

### @howaboua/pi-live-voice — 0.1.3

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  - Added **Native Audio Dictation** to `/live-voice` and the LAN remote. With GPT-6.3 Astra through Pi Codex Provider, dictation can attach recordings to your draft. Other models still receive text.
  - Turn on **Send on finish** to send the recording immediately without sending your draft.
  - Play, transcribe or remove clips before sending. Slow uploads no longer cut into the time available for transcription.
  - Submitted recordings stay on the Pi host for 7 days by default. Change **Keep recordings (days)** to adjust retention.

[Full changelog](./packages/pi-live-voice/CHANGELOG.md)

### @howaboua/pi-observatory — 0.0.6

- The investigation guide distinguishes read-only evidence gathering from starting the viewer or collectors.

[Full changelog](./packages/pi-observatory/CHANGELOG.md)

### @howaboua/pi-pet — 0.1.14

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  Pi Pet’s desktop prompt now follows Pi Live Voice’s Native Audio Dictation setting. Record a clip, then attach it to your draft or send it directly when **Send on finish** is on.

[Full changelog](./packages/pi-pet/CHANGELOG.md)

### @howaboua/pi-reactions — 0.0.3

- Added optional per-reaction keyboard shortcuts for the latest finished reply. No keys are bound by default.

[Full changelog](./packages/pi-reactions/CHANGELOG.md)

### @howaboua/pi-sandbox — 0.1.11

- Updated Code Mode integration for Codex Conversion 5.3.

[Full changelog](./packages/pi-sandbox/CHANGELOG.md)

### @howaboua/pi-shepherdr — 1.1.2

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  - Shepherdr can read saved Board memberships and child routes in sessions that still contain older `/root` references.
  - Shepherdr now directs Pi to use Herdr Core for non-Pi agents, including when a message targets one through `agents`.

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

### @howaboua/pi-stuff — 0.0.127

- Bundled updates:

  - **@howaboua/pi-github-watch**: GitHub Watch now appears in Code Mode’s tool instructions so agents can follow PR feedback and Actions runs without repeatedly calling the GitHub CLI. Pi loads precompiled, minified JavaScript from npm.
  - **@howaboua/pi-live-voice**:

    Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

    - Added **Native Audio Dictation** to `/live-voice` and the LAN remote. With GPT-6.3 Astra through Pi Codex Provider, dictation can attach recordings to your draft. Other models still receive text.
    - Turn on **Send on finish** to send the recording immediately without sending your draft.
    - Play, transcribe or remove clips before sending. Slow uploads no longer cut into the time available for transcription.
    - Submitted recordings stay on the Pi host for 7 days by default. Change **Keep recordings (days)** to adjust retention.

  - **@howaboua/pi-shepherdr**:

    Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

    - Shepherdr can read saved Board memberships and child routes in sessions that still contain older `/root` references.
    - Shepherdr now directs Pi to use Herdr Core for non-Pi agents, including when a message targets one through `agents`.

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

