---
"@howaboua/pi-roam-better-skills-tool": patch
---

**FEATURES**

- Write skills in Roam. **Skills**, in the sidebar and in Settings, lists them all: make one, edit it, drag it to another category, or move it between Global, a project and a chat.
- Hide the Skills link under Preferences without changing the skills agents can use.
- In Skills search, use ↑ and ↓ to choose a skill and Enter to open it. Keep typing to narrow the list.
- Agents can write and improve skills, with files and scripts. Ask one to remember how something is done.
- See every version of a skill and who changed it, and restore any of them.
- Type `@` to hand a skill to an agent.
- The page also shows skills from your projects and home folder. Copy them into Roam, one by one or your whole home folder at once, or copy a Roam skill into a repository.
- **Skill creator**, a skill you can change or delete, tells agents how to write a good one and where it belongs.
- Agents can read several skills together.
- Agents see one plain list of names, without labels for where a skill is kept. Of two with the same name they get the nearest one, and a copy in Roam replaces the file it came from.
- Better Skills lists skills offered by connected MCP servers. MCP still asks before one loads.

**CHANGES**

- Skills made for Claude Code, Codex, Gemini, Cursor and OpenCode count too, in projects and in your home folder. `~/.agents/skills` is no longer left out.
- Roam’s own **Skills** settings now decide whether skills from projects and your home folder count, custom folders included.
- The **Skills on demand** switch is gone. To stop using Better Skills, turn it off in Plugins, or choose **Disable here** for one place.
- Folders you set yourself keep working. New installations have no folder settings.

**FIXES**

- One malformed `SKILL.md` no longer prevents the agent from listing and reading other skills. The Skills page says what’s wrong with it.
- The agent can find and read standalone Markdown skills directly inside a skills folder, just as it can in the terminal.
