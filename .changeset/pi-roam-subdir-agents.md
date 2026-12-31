---
"@howaboua/pi-roam-subdir-agents": patch
---

**FEATURES**

- Nested `AGENTS.md` loading now pauses automatically when Pi Roam’s native working-folder instructions switch is off, and exposes passive `status` inspection.

**FIXES**

- Agents now get nested `AGENTS.md` instructions when a shell command keeps running in the background.
- They also get them when a command includes variables, wildcards, redirects, loops or groups of commands in parentheses.
- When a search such as `rg` finds files in a folder, agents get that folder’s instructions right away. In PCC cells this needs the PCC update too.
- Nested subdirectories now also load `AGENTS.override.md`, `AGENTS.MD`, `CLAUDE.md` and `CLAUDE.MD` in the same precedence order as Pi Roam.
