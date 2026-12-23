# Roam follow-ups

## Audit each port against the TUI

Compare the active code paths, not just the settings screens. For each difference, record the user-visible effect and decide whether to restore it, keep a deliberate Roam difference, or document a missing API in [missing_hooks.md](./missing_hooks.md). Check defaults and overrides, tool discovery and execution, UI feedback, cancellation, restart and saved state. Verify the same scenario on both hosts before closing an item.

- [ ] **PCC:** compare tool availability, media, shell controls, notebook state and display options. Include Custom tool labels, Tool details (Minimal, Compact, Preview), Status line and Background shells widget. Keep Psychoscript as the only execution engine.
- [ ] **Comms:** check Notes freshness, rollover settings, history, Board notifications and swarm controls. Distinguish enabling an action from triggering it.
- [ ] **Codex Provider:** compare routing, reasoning, service tiers, cache identity, retries and compaction across subscription and Direct routes.
- [ ] **Nested AGENTS.md:** compare discovery triggers, deduplication, edits, branch changes and notices.
- [ ] **Ask:** compare prompt validation, wait and steer delivery, handoffs and reply visibility. Verify blank Other/rephrase and default handoff choices in Inbox.
- [ ] **Skills:** verify native mentions, fresh-window guidance, custom roots and new-skill notices in a live session. Compare with Pi-loaded skills as well as directory discovery.
- [ ] **Web:** verify live Codex OAuth, follow-up references, cancellation and source cards in Code and Notebook. Compare native and Howaboua Codex accounts.
- [ ] **Imagegen:** verify generated previews, saved paths and recent-image edits on both billing routes before claiming live parity.

- [ ] **Browser:** verify popup ownership and background screenshots in Chrome. Compare automatic CDP discovery, launch defaults and remote Node selection with Roam Machines.
- [ ] **Sites:** check local project operations and remote management separately. Verify account changes and expired discovery sessions.
- [ ] **GitHub Watch:** check live transient failures, resuming paused watches, notice delivery and concurrent feedback without duplicate wakes.

- [ ] **MCP:** it replaces the built-in `pi.mcp`, which people turn off. Try it with a real server that signs in from an HTTPS page, and with PCC in Code and Notebook. Still missing compared with the built-in one:
  - **Before the first release:** `mcp.json` in a project and on a session's machine, whose servers run where the session works. Keep the connection on Pi's server so tasks, events, skills and apps work as they do now. Web addresses go through `machineFetch`. Only the session's worker can start a program there (`MachineProcesses`), so it passes the program's input and output on.
  - Headers and environment variables for a server. The built-in one lacks them too, but the terminal has them.
  - Servers' prompts. The terminal has them as commands.
  - Bringing over servers made with the built-in plugin.
  - Radius's MCP server, which only the built-in kind can hold.

## Agent-facing text pass, both hosts

- [x] **Stop telling agents what harness they run in.** They don't care. Go through everything a model reads: tool descriptions and errors, prompt sections, notices, handoffs, summaries and voice prompts, in `shared/`, `roam/plugins/*` and `pi/extensions/*`. Say "you" first. Drop Pi, Roam, Durable and plugin names, and Code or Notebook Mode where the agent can't act on it. Known spots: the voice prompts and progress updates ("connected Pi agent", "Pi progress", "Pi has it too"), the voice context summary prompt ("the current Pi conversation") and Shepherdr's tool text.
  - Keep a name only when the agent needs it to act, such as a tool, command, setting or path, or to tell two agents apart. A voice assistant still needs some word for the agent it delegates to.
  - Text people read, such as settings, can keep product names. Don't rename persisted or wire values.
  - Changing prompt text resets its cache once, so do each prompt in one go.

## Remaining feature gaps from the settings audit

- **PCC:** command-backed TOML tools, Notebook startup profiles, heap and output limits, saved previews for text-only models and shell controls outside the conversation.
- **Comms:** session pruning, generated Board summaries, consolidation, cross-board search and viewer or archive workflows.
- **Codex Provider:** context window overrides, historical usage and backfill, reasoning changes during WebSocket continuation, bulk Fast mode and full versus delta diagnostics.
- **Web Run and Imagegen:** check provider-specific aliases and renamed transports. **Nested AGENTS.md:** compare trace limits and notice behaviour when guidance cannot be read.

## Options lost when plugins moved from pi-durable-components

Found by comparing settings and text, not by running both versions. Some may have been cut on purpose, so check with Igor before restoring one.

- [ ] **Grok Tools:** let the agent look back at images it generated. Restore first.
- [ ] **Live Voice:** type into a call. Restore first.
- [ ] **Grok Tools:** switches for web search, image understanding and image generation.
- [ ] **Nested AGENTS.md:** custom guidance file names.
- [ ] **PCC:** block image reading, and custom `ffmpeg` and `ffprobe` paths.
- [ ] **GitHub Watch:** poll interval and first pull request delay.

## UI questions

- [ ] **PCC activity labels.** Can a single-operation cell show what it did instead of “Ran a cell”? Keep model-facing tool names unchanged.
- [ ] **PCC tool activity.** Try the usual chat view with Steps closed before changing anything. Is the inline summary enough to follow a run and spot failures? Roam opens Steps for full input and output. PCC controls the inline summaries and collapses more than three nested calls. Keep the current layout if it works in everyday use.
- [ ] **Back from Plugins.** Try a Back button on the Plugins page using Roam’s public `TitleBarView` replacement. Keep the built-in bar and add one item. Check return to the originating session after Apply, direct page loads without a previous session, and compatibility with other title-bar replacements.
