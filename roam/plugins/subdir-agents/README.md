# Nested AGENTS.md

Pi Roam loads `AGENTS.md` at and above the conversation folder. This plugin appends nested guidance to the tool result that discovered it, not to the system prompt. In PCC, open Steps to see which files a cell loaded.

## Features

- Checks `path` and `file_path` after successful tool calls in the conversation’s execution environment.
- Checks literal paths in successful native `bash` commands and PCC Code and Notebook shell traces, including `cat src/file.ts`, `cd src && ls` and `git -C src ls-files`. It also checks the PCC working directory. It doesn't evaluate shell expressions or scan command output.
- Reloads edited guidance on the next relevant read. Each conversation tracks revisions separately by environment and path, so concurrent reads of unchanged files don't repeat them.

## Settings

- **Enable nested AGENTS.md discovery**: Turn automatic discovery on or off per workspace or session.
