# Better Skills (`howaboua.skills`)

Agents list and read skills on demand with `howaboua__skills__settings__skills`. The standing prompt holds no skill names. New skills are announced on the next turn.

## Skills in Roam

A skill is a thing of kind `howaboua.skills.skill`: name, description, category, instructions, files and versions. It works in its place (Global, a project or a chat) and everything below. Agents see one skill per name, the nearest: chat, project, Global, then the home folder. In the same place the one in Roam wins over a file, so a project's file wins over Global and Global wins over the home folder. One that lost is still read as `roam:<skill>@<id>`.

Tools:

- `howaboua__skills__skill__make`: makes one in the chat, or in `workspace`. Refuses a name already used in that place.
- `__edit`: exact replacements in the instructions. `__change`: description, category, or all instructions.
- `__write_file`, `__remove_file`: files. Up to 50, text only.
- Roam's `pi__things__workspace__*` tools rename, move and remove it, or ask for a higher role.

Making needs Editor in the place, changing needs Participant. Every change keeps a version, up to 100.

`references/<topic>.md` is read by the skill's name plus its path. If a skill has any other file, reading it copies the whole skill to `~/.cache/roam-skills/` on the chat's machine and gives the path. In a chat without a machine the text still works and scripts don't.

Markdown documents named `Skill: <name>` still count as skills. Their first line that isn't a heading is the description. `Skill: <name>/references/<topic>` is a reference and `· Category: <category>` at the end of a name sets the category.

## Skills on disk

Read in place, and only when Roam's **Skills** settings allow it:

- **Project skills**: `.pi/skills`, `.agents/skills`, `.claude/skills`, `.gemini/skills`, `.cursor/skills` and `.opencode/skills` in the project. This switch covers a project's Roam skills too.
- **Home folder skills**: `~/.config/pi/skills`, `~/.pi/agent/skills`, and the same agents' folders at home, `~/.config/opencode/skills` and `~/.codex/skills` among them.

Skills an agent ships with are left out. A skill found in several folders is listed once. Folders set in an earlier version still count until **Use the standard folders** is chosen in the settings.

Layout: `<skill>/SKILL.md` or `<category>/<skill>/SKILL.md`, lowercase with hyphens. The file starts with YAML frontmatter that has `name`, matching the folder, and `description`. The Skills page shows why a broken one can't be used.

**Copy to Roam** makes a skill in the folder's own place: the project, or Global for the home folder. It says which files stayed behind. **Copy all to Roam** on the home folder skips skills whose files Roam can't hold.

**Copy to a repository** writes `.agents/skills/<name>` and links `.claude/skills/<name>` to it. A skill that is already there is updated where it is. Files Roam doesn’t hold, such as pictures, stay.

## Reading

- `list`, `list <category>`, `list roam`
- `read <skill>`, `read <skill> references/<topic>`, `read roam:<skill> file:<skill>`
- A bare name works when it's unique. Otherwise copy the selector from the list, with its `@id` if it has one.
- Skills from connected MCP servers are listed too. Reading one says how to load it.

`howaboua__skills__settings__status` reports the settings in effect.
