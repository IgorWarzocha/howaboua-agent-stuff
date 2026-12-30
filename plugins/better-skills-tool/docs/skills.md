# Progressive Skills (`howaboua.skills`)

Replaces eager full-catalog skill prompts with an on-demand `skills` tool (`howaboua__skills__settings__skills`) so prompt prefixes stay small and cache-friendly, while surfacing newly added filesystem skills chronologically.

## File sources

Roam’s **Home folder skills** and **Project skills** switches take precedence over custom directories. Without readable Roam Skills settings, file discovery and project skill documents are off. Global and chat documents still follow their own access rules.

Fresh settings use Roam’s standard directories. Existing installations keep saved exclusions and legacy fallbacks until reset. **Reset to Roam defaults** clears custom sources and exclusions, stops searching `~/.pi/agent/skills` and follows Roam’s ancestor search outside Git.

## Agent Tools

- `howaboua__skills__settings__skills`: progressive catalog lookup (`""` to discover, `list [category...]`, `read <exact-skill-name> [skill-or-reference...]`). Also appends external skills contributed by optional providers (such as MCP servers); reading an external skill returns its provider load hint so human approval gates remain intact.
- `howaboua__skills__settings__status`: read-only inspection of effective settings (`enabled`, `globalRoot`, `sessionRoot`, `includeProjectSkills`, `excludeUserAgentsSkills`, `legacyDiscovery`), `nativeSkills` (`held`, `user`, `project`), and `externalSkillCount`. Available even when progressive skills are disabled.

## Skills in Roam

Use **Your preferences → Better Skills** to create and categorise skills. For example, `list writing` lists skills in the writing category.

To create one directly, name a Markdown document `Skill: Pocket Notes` in a chat, its project or **Global**. Give the agent read access. No working folder is needed. The **Project skills** switch applies to project documents too.

`list roam` shows accessible skills and where they live. `read roam:pocket-notes` prefers the chat, then the project, then Global. To select a different copy, use the selector ending in `@id` from the list.

For a supplement, create `Skill: Pocket Notes/references/examples` in the same place. Leave the category out of the reference name, even if the parent is called `Skill: Pocket Notes · Category: writing`. Reading the skill lists reference paths without loading their contents. Read just the examples with `read roam:pocket-notes references/examples`. Rename duplicate parent titles in the same place before adding references.

Use `read file:pocket-notes` for the filesystem version. A bare name works when unique. If document names overlap, copy the selector from the list, including its `@id`. Mix sources in one read: `read roam:pocket-notes file:pocket-notes`. After a file skill, bare references take precedence over chat skills. Use `roam:` to select the chat skill or start another command with `;`.

## Flat vs. Hierarchical Layout

Group skills under `<category>/<skill>/SKILL.md` using lowercase kebab-case category names (`^[a-z0-9]+(?:-[a-z0-9]+)*$`) so agents can list one domain at a time (for example, `list code visual`) and read scoped references under `references/`.

```text
# Flat layout
~/.config/pi/skills/
  code-review/SKILL.md
  codebase-hygiene/SKILL.md
  testing/SKILL.md
  writing/SKILL.md

# Hierarchical layout
~/.config/pi/skills/
  code/
    code-review/SKILL.md
    codebase-hygiene/SKILL.md
    testing/
      SKILL.md
      references/
        mocking.md
  communication/
    writing/SKILL.md
```

Keep `~/.agents/skills` excluded by default (shared with other tools that expect a flat directory).

## Migrating a Flat Skills Directory

Ask an agent to reorganize a flat directory (such as `~/.config/pi/skills` or `~/.pi/agent/skills`) into 4–8 broad kebab-case category folders:

1. Inspect top-level `<skill>/SKILL.md` frontmatter names and descriptions without altering bodies.
2. Propose `<old> -> <category>/<skill>` moves and check for duplicate names or absolute path references.
3. Wait for approval before moving files; leave `~/.agents/skills` untouched.
4. Verify valid YAML frontmatter (matching `name`, non-empty `description`, non-empty body) and kebab-case categories after moving.
