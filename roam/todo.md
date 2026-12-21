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

## UI questions

- [ ] **PCC activity labels.** Can a single-operation cell show what it did instead of “Ran a cell”? Keep model-facing tool names unchanged.
- [ ] **PCC tool activity.** Try the usual chat view with Steps closed before changing anything. Is the inline summary enough to follow a run and spot failures? Roam opens Steps for full input and output. PCC controls the inline summaries and collapses more than three nested calls. Keep the current layout if it works in everyday use.
- [ ] **Back from Plugins.** Try a Back button on the Plugins page using Roam’s public `TitleBarView` replacement. Keep the built-in bar and add one item. Check return to the originating session after Apply, direct page loads without a previous session, and compatibility with other title-bar replacements.
