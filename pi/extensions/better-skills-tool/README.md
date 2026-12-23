# Pi Better Skills

Have hundreds of skills without paying for them in every prompt. The agent browses them by category and reads only what it needs.

```bash
pi install npm:@howaboua/pi-better-skills-tool
```

You need the latest Pi and Node.js 22.19 or newer. It's part of `pi-extensions` and `pi-stuff`.

Put your skills in folders by topic:

```text
~/.pi/agent/skills/<category>/<skill>/SKILL.md
```

The agent sees the categories, then the skills in one, then reads a skill or a single reference from it. Add a skill and it hears about it on its next turn. No reload.

You can still call a skill yourself with `/skill:<name>`. Start Pi without `--no-skills`.

If you have a handful of skills and no categories, Pi's built-in list does the job. You don't need this.

## Good to know

- A project's own skills in `.pi/skills` and `.agents/skills` count too, once you trust the project.
- The global `~/.agents/skills` is left out. Other coding agents use it and may not cope with categories.
- If you had the old `codex-conversion-custom-tools/skills.toml`, remove it.
- Outside Pi, use [Better Skills over MCP](../../../mcp/skills).
