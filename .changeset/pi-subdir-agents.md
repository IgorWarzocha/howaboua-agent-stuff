---
"@howaboua/pi-subdir-agents": patch
---

**FEATURES**

- Subdir Agents is now part of `@howaboua/pi-extensions` and `@howaboua/pi-stuff`. If you also installed it on its own, only one copy runs.
- Reading a nested `AGENTS.md` also loads the ones in the folders above it.

**FIXES**

- Files Pi already loaded aren’t sent again, also through symlinks.
- Shell comments, option values and redirected output are no longer mistaken for paths.
