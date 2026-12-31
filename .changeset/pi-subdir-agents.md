---
"@howaboua/pi-subdir-agents": patch
---

**FIXES**

- Agents get nested `AGENTS.md` instructions when a shell command includes variables, wildcards, redirects, loops or groups of commands in parentheses.
- Searches that list filenames or keep them with `head`, `sort` or `cut -d: -f1` bring in the instructions of the folders they found. Matching text alone no longer counts as a filename.
