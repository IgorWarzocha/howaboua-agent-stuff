# Skills

Have hundreds of skills without paying for them in every prompt. The agent browses them by category and reads only what it needs.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-better-skills-tool
```

Put skills in `<category>/<skill>/SKILL.md` under your skills folder. Skills without a category work too. The agent sees the categories first, then the skills in one, then reads a skill or a single reference from it.

Add a skill and the agent hears about it on its next turn. No reload.

A project's own skills in `.pi/skills` or `.agents/skills` come first when names clash.

## Settings

Choose which skill folders count, and point the global or project folder elsewhere. The shared `~/.agents/skills` is left out at first, because other coding agents use it and may expect it flat.

Leave Roam's own **User** and **Project** skill switches on. You need them to mention a skill yourself. This plugin only takes the long list out of the prompt.

If you have a handful of skills and no categories, Roam's built-in list does the job. You don't need this.
