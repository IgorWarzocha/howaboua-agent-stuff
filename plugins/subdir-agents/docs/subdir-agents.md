# Nested AGENTS.md (`howaboua.nested-agents-md`)

Lazily discovers subdirectory guidance files (`AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, `CLAUDE.MD`) when tools touch paths below the conversation working folder, injecting each changed file chronologically so prompt caching stays intact.

## Native `pi.prompt` Alignment

- Ancestor guidance files from `/` down to the conversation working folder remain owned by Roam's built-in `AGENTS.md files` (`pi.prompt.agents-files`).
- When native `AGENTS.md files` has `workingFolder` turned off for a place, subdirectory injection automatically pauses.

## Agent Tools

- `howaboua__nested_agents_md__settings__status`: read-only inspection of effective settings (`enabled`, `nativeWorkingFolder`, `active`) and `loadedPaths` already injected in the current conversation.
