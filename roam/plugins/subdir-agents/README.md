# Nested AGENTS.md

Pi Roam loads `AGENTS.md` at and above the conversation folder. This plugin appends nested guidance as the agent reaches new directories, without changing the initial prompt.

## Features

- Checks `path` and `file_path` after successful tool calls in the conversation’s execution environment.
- Checks literal paths in successful native `bash` commands and PCC Code and Notebook shell traces, including `cat src/file.ts`, `cd src && ls` and `git -C src ls-files`. It also checks the PCC working directory. It doesn't evaluate shell expressions or scan command output.
- For paths the shell trace doesn't cover, use `discover` (`text(await tools.nested_agents_md({path:"src/file.ts"}))` in PCC). It returns the path and text of each new guidance file, outermost first.
- Reloads edited guidance on the next relevant read. Each conversation tracks revisions separately by environment and path, so concurrent reads of unchanged files don't repeat them.

## Settings

- **Enable nested AGENTS.md discovery**: Toggle the `discover` tool and post-tool discovery hook per workspace or session.
