---
"@howaboua/pi-subdir-agents": patch
---

- Skip guidance Pi already loaded from global and ancestor files, including symlink aliases. Deliver new or changed nested guidance once per file.
- Find guidance for literal paths such as `ls src` without mistaking shell comments, option values or redirected output for paths to read.
- Reading a nested `AGENTS.md` directly now also loads the ones in the folders above it.
- Subdir Agents is now part of `@howaboua/pi-extensions` and `@howaboua/pi-stuff`. If you also installed it on its own, only one copy runs.
