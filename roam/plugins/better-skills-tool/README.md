# Skills

Pi Roam plugin for progressive, hierarchical skill discovery via `ExecutionEnv`. Instead of injecting a flat `<available_skills>` catalog into every system prompt, the agent lists categories on demand, reads selected skills and scoped Markdown references, and keeps the prompt prefix cache-friendly.

## Usage

Use **Howaboua Skills** to configure progressive discovery. The guidance asks agents to check the catalog at the start of each context window. In PCC Code and Notebook, use `await tools.skills({})` for discovery and `await tools.skills({command: "read code-review"})` to read a skill.

Leave Roam’s built-in **User** and **Project** switches on for native skill mentions. The plugin suppresses only the flat prompt section while the tool and execution environment are available. The tool scans its own roots independently of those switches.

Commands:

```text
list
list code visual
read code-review
read communication codebase-hygiene
read codebase-hygiene testing js-ts
read communication conversation writing; read codebase-hygiene testing
```

Call with no command to see usage and the available catalog. Results exceeding 48 KiB include an `Incomplete` marker and an exact `--offset <byte>` continuation command.

## Directory layout

Place skills under `<root>/<category>/<skill>/SKILL.md` (categories and skill names use lowercase letters, numbers, and single hyphens). Top-level `<root>/<skill>/SKILL.md` packages remain supported.

Repo-level skills from `<cwd>/.pi/skills` (or the configured repo-level directory) and ancestor `.agents/skills` up to `.git` appear under the `session` category and take precedence over global skills of the same name. Global `~/.agents/skills` is excluded by default because other coding agents share it and may expect a flat directory.

## Settings

Choose which skill directories to include and override the global or repo-level skills directory. When enabled, Skills announces new discoveries automatically. It lists up to 12 new names inline and accepts commands up to 4 KiB.
