---
"@howaboua/pi-skill-harness-and-agent-engineering": patch
---

- Added cache-miss classification guidance in `prompt-caching` to catch mid-session misses that recover on the next turn and properly separate warranted cold starts from avoidable prefix breaks.
- Split deep checklists in `harness-checklist` and retrospective multi-session workflows in `agent-session-diagnostics` into `references/`, and removed private tool references from `agent-session-diagnostics`.
- Tightened `agent-tool-design` to remove repeated rules while keeping all tool-boundary checks intact.
