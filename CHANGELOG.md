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

### @howaboua/agent-comms-core — 0.0.4

- Large Notes and Board archives load pages faster. Notes listings no longer read every note’s contents, and byte counts stay accurate when older clients edit notes.
- Filtering Notes to a small agent subtree is faster. Searches that match many notes in a broad subtree can take longer.

[Full changelog](./mcp/comms/core/CHANGELOG.md)

### @howaboua/agent-comms — 0.0.4

- The Notes viewer skips unchanged responses and updates only the entries that changed. Repeated requests reuse database connections.

[Full changelog](./mcp/comms/server/CHANGELOG.md)

### @howaboua/comms-viewer — 0.0.2

- Initial release of the Agent Comms terminal viewer. Browse boards, create threads with `w`, reply with `a`, and enable Vim keybindings in Settings (`s`). Configuration lives under `~/.agents/howaboua-agent-comms/` by default, or `AGENT_COMMS_HOME` when set.

[Full changelog](./mcp/comms/viewer/CHANGELOG.md)

### @howaboua/better-skills — 0.0.3

- Skill discovery reads full instructions only when requested. Reads recheck that the skill is still visible and inside an allowed directory.

[Full changelog](./mcp/skills/CHANGELOG.md)

### @howaboua/pi-agent-comms — 0.2.2

- Task boundary reminders now work on any context window, with new 64k and 128k presets. They show usage against actual capacity and prompt the agent to save missing or stale checkpoints. Reminders remain off by default.
- Notes and History open and search faster in long sessions, especially after repeated note edits or context rollovers.
- Agent Comms does less work at startup and between turns. The Board viewer skips unchanged updates.

[Full changelog](./packages/pi-agent-comms/CHANGELOG.md)

### @howaboua/pi-ask — 0.0.26

- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./packages/pi-ask/CHANGELOG.md)

### @howaboua/pi-better-skills-tool — 0.0.19

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  - Skill discovery and lookup avoid scanning the same package directories repeatedly.

[Full changelog](./packages/pi-better-skills-tool/CHANGELOG.md)

### @howaboua/pi-browser — 0.0.20

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  - Repeated browser actions run faster, especially when clicking, filling or typing in the same tab or connecting over SSH.

[Full changelog](./packages/pi-browser/CHANGELOG.md)

### @howaboua/pi-cache-hit-predictor — 0.0.2

- Update notices now follow Pi’s `collapseChangelog` setting.
- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./packages/pi-cache-hit-predictor/CHANGELOG.md)

### @howaboua/pi-chatgpt-sites — 0.0.11

- Sites reuses its connection across calls in a Pi session. A failed save no longer triggers a retry that could repeat changes already applied.

[Full changelog](./packages/pi-chatgpt-sites/CHANGELOG.md)

### @howaboua/pi-codex-conversion — 5.5.0

- **Breaking:** Use `/pcc` instead of `/codex`. Existing subcommands are unchanged.
- Added **Psychoscript Code** for confined JavaScript and **Psychoscript Notebook** for TypeScript syntax without type checking. Both require Node.js 24+ or Bun 1.4+ and the optional `psychoscript` package. VM Code remains the default.
- Compare execution modes in `/pcc` → **General**. An unsupported saved mode stays selected but inactive until you upgrade or choose another mode.
- Both Psychoscript modes move large idle bindings to disk. The notebook adds checkpoints and concurrent isolated cells. Resetting it leaves shared data on disk for other sessions.
- If a Psychoscript checkpoint fails to load, execution stops without overwriting it. Reset the notebook or load a working profile or recovery candidate to resume.
- TS Notebook now captures changes between cells and retries failed checkpoint writes. VM Code no longer leaks worker memory or spins on promises that never settle.
- Foreground commands no longer wait behind idle background sessions. Shell input arrives in order, cancellation works during startup and results flag dropped output.
- With **Compact system prompt** enabled, background shells started in one cell share one short notice.
- Large audio files and patch previews load faster. Large edits no longer fail when the combined file versions exceed the `apply_patch` output buffer.
- Local checkouts skip the startup npm check. Long sessions spend less time redrawing tool traces and shell status. Expanding an old patch shows the original preview.

[Full changelog](./packages/pi-codex-conversion/CHANGELOG.md)

### @howaboua/pi-codex-guardian — 0.0.4

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  - Repeated tool approvals run faster because Guardian reuses its isolated argument checker.

[Full changelog](./packages/pi-codex-guardian/CHANGELOG.md)

### @howaboua/pi-codex-imagegen — 0.0.21

- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./packages/pi-codex-imagegen/CHANGELOG.md)

### @howaboua/pi-codex-provider — 0.1.4

- **Breaking:** Use `/openai-codex` instead of `/codex-provider`. Existing subcommands are unchanged.
- **Intelligent prewarming** can open a Codex connection while you type, without sending a prompt. It’s off by default.
- The status line shows how long until each quota resets, in days, hours or minutes.
- Codex uses less CPU while streaming replies and recording usage. Replayed requests no longer bring back fields removed since the previous response.

[Full changelog](./packages/pi-codex-provider/CHANGELOG.md)

### @howaboua/pi-codex-web-run — 0.0.15

- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./packages/pi-codex-web-run/CHANGELOG.md)

### @howaboua/pi-codex-wire — 0.2.0

- Added `@howaboua/pi-codex-wire/developer-context` for extensions that register context briefings or coordinate developer messages without importing Pi Codex Conversion.
- Reduced per-turn CPU overhead when scanning large tool outputs and images for developer message carriers.
- Faster local audio reads with lower peak memory usage when loading large audio files.

[Full changelog](./packages/pi-codex-wire/CHANGELOG.md)

### @howaboua/pi-extensions — 0.0.121

- Bundled updates:

  - **@howaboua/pi-ask**:

    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-better-skills-tool**:

    Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

    - Skill discovery and lookup avoid scanning the same package directories repeatedly.

  - **@howaboua/pi-cache-hit-predictor**:

    - Update notices now follow Pi’s `collapseChangelog` setting.
    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-github-watch**:

    - GitHub Watch checks pull request status, comments, reviews and threads in one request instead of four.

  - **@howaboua/pi-gpt-switcher**:

    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-live-voice**:

    - LAN voice calls use less CPU while streaming replies. Slow connections no longer lose tool completion events that could leave Pi Pet showing a running tool.
    - The LAN browser shows a shortened preview of oversized Pi events instead of dropping them.
    - Gemini, OpenAI dictation and Grok voice sessions use fewer temporary audio buffers.

  - **@howaboua/pi-reactions**:

    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-shepherdr**:

    - Monitoring active workers uses less CPU and disk I/O. Worker notices keep arriving when the set of monitored sessions changes.
    - Starting a reviewer in a large repository no longer blocks Pi while Git checks the working tree.

  - **@howaboua/pi-suggestions**:

    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-unicode-charts**:

    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./packages/pi-extensions/CHANGELOG.md)

### @howaboua/pi-github-watch — 0.0.14

- GitHub Watch checks pull request status, comments, reviews and threads in one request instead of four.

[Full changelog](./packages/pi-github-watch/CHANGELOG.md)

### @howaboua/pi-google-interactions-provider-beta — 0.1.2

- Turns use less CPU when the session’s developer messages haven’t changed.

[Full changelog](./packages/pi-google-interactions-provider-beta/CHANGELOG.md)

### @howaboua/pi-gpt-switcher — 0.1.10

- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./packages/pi-gpt-switcher/CHANGELOG.md)

### @howaboua/pi-grok-tools — 0.0.2

- Fixed inflated usage reporting on Grok hosted tool calls and improved search result formatting.
- Folded hosted source links by default with styled click-to-expand links and removed redundant footer status text.

[Full changelog](./packages/pi-grok-tools/CHANGELOG.md)

### @howaboua/pi-live-voice — 0.1.4

- LAN voice calls use less CPU while streaming replies. Slow connections no longer lose tool completion events that could leave Pi Pet showing a running tool.
- The LAN browser shows a shortened preview of oversized Pi events instead of dropping them.
- Gemini, OpenAI dictation and Grok voice sessions use fewer temporary audio buffers.

[Full changelog](./packages/pi-live-voice/CHANGELOG.md)

### @howaboua/pi-observatory — 0.0.7

- The npm package now ships minified JavaScript to reduce download size.

  - Session indexing and dashboard queries run faster. Observatory skips symlinked session files.
  - Recording live telemetry no longer blocks Pi tool calls.

[Full changelog](./packages/pi-observatory/CHANGELOG.md)

### @howaboua/pi-pet — 0.1.14

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  Pi Pet’s desktop prompt now follows Pi Live Voice’s Native Audio Dictation setting. Record a clip, then attach it to your draft or send it directly when **Send on finish** is on.

[Full changelog](./packages/pi-pet/CHANGELOG.md)

### @howaboua/pi-reactions — 0.0.4

- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./packages/pi-reactions/CHANGELOG.md)

### @howaboua/pi-sandbox — 0.1.12

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  - Sandbox commands start faster. Long-running commands need fewer status checks and send only new output.

[Full changelog](./packages/pi-sandbox/CHANGELOG.md)

### @howaboua/pi-shepherdr — 1.1.4

- Monitoring active workers uses less CPU and disk I/O. Worker notices keep arriving when the set of monitored sessions changes.
- Starting a reviewer in a large repository no longer blocks Pi while Git checks the working tree.

[Full changelog](./packages/pi-shepherdr/CHANGELOG.md)

### @howaboua/pi-skill-chrome-cdp — 0.0.6

- Shortened the `chrome-cdp` trigger description, removed its title preamble, and moved the full CLI command catalog into `references/commands.md` to reduce startup load.

[Full changelog](./packages/pi-skill-chrome-cdp/CHANGELOG.md)

### @howaboua/pi-skill-code — 0.0.6

- The repository-delivery skill now explains how to publish and verify GitHub PR artifacts against the tested commit, with essential results kept in the PR body.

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

### @howaboua/pi-skills — 0.0.31

- Bundled updates:

  - **@howaboua/pi-skill-code**:

    - The repository-delivery skill now explains how to publish and verify GitHub PR artifacts against the tested commit, with essential results kept in the PR body.

[Full changelog](./packages/pi-skills/CHANGELOG.md)

### @howaboua/pi-stuff — 0.0.129

- Bundled updates:

  - **@howaboua/pi-ask**:

    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-better-skills-tool**:

    Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

    - Skill discovery and lookup avoid scanning the same package directories repeatedly.

  - **@howaboua/pi-cache-hit-predictor**:

    - Update notices now follow Pi’s `collapseChangelog` setting.
    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-github-watch**:

    - GitHub Watch checks pull request status, comments, reviews and threads in one request instead of four.

  - **@howaboua/pi-gpt-switcher**:

    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-live-voice**:

    - LAN voice calls use less CPU while streaming replies. Slow connections no longer lose tool completion events that could leave Pi Pet showing a running tool.
    - The LAN browser shows a shortened preview of oversized Pi events instead of dropping them.
    - Gemini, OpenAI dictation and Grok voice sessions use fewer temporary audio buffers.

  - **@howaboua/pi-reactions**:

    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-shepherdr**:

    - Monitoring active workers uses less CPU and disk I/O. Worker notices keep arriving when the set of monitored sessions changes.
    - Starting a reviewer in a large repository no longer blocks Pi while Git checks the working tree.

  - **@howaboua/pi-suggestions**:

    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-unicode-charts**:

    - Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

  - **@howaboua/pi-skill-code**:

    - The repository-delivery skill now explains how to publish and verify GitHub PR artifacts against the tested commit, with essential results kept in the PR body.

[Full changelog](./packages/pi-stuff/CHANGELOG.md)

### @howaboua/pi-subdir-agents — 0.0.12

- Pi now loads precompiled, minified JavaScript from npm instead of transpiling TypeScript at startup.

  - Large searches and file listings check fewer directories for guidance. Pi still detects edits to `AGENTS.md` when the file size and modification time stay the same.

[Full changelog](./packages/pi-subdir-agents/CHANGELOG.md)

### @howaboua/pi-suggestions — 0.0.6

- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./packages/pi-suggestions/CHANGELOG.md)

### @howaboua/pi-unicode-charts — 0.1.7

- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./packages/pi-unicode-charts/CHANGELOG.md)

