---
"@howaboua/pi-roam-subdir-agents": patch
---

- Load nested `AGENTS.md` guidance as the agent reaches each directory without repeating instructions already in context.
- Follow literal paths in successful shell commands and PCC traces without evaluating shell expressions or scanning command output.
- Recognise the same guidance through symlinks and stop at the repository boundary when reading external projects.
- **Override here** starts from the settings that already apply, so nothing changes until you change it.
