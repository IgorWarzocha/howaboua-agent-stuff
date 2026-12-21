// Layout examples and copy-ready agent migration prompt for the Skills Settings screen.

export const FLAT_LAYOUT_EXAMPLE = `~/.config/pi/skills/
  code-review/SKILL.md
  codebase-hygiene/SKILL.md
  testing/SKILL.md
  writing/SKILL.md
  conversation/SKILL.md
  browser-qa/SKILL.md
  image-prep/SKILL.md`;

export const HIERARCHICAL_LAYOUT_EXAMPLE = `~/.config/pi/skills/
  code/
    code-review/SKILL.md
    codebase-hygiene/SKILL.md
    testing/
      SKILL.md
      references/
        mocking.md
  communication/
    conversation/SKILL.md
    writing/SKILL.md
  media/
    image-prep/SKILL.md
  web/
    browser-qa/SKILL.md`;

export const MIGRATE_SKILLS_PROMPT = `Reorganize my flat Pi skills directory into the progressive hierarchical layout used by the Skills plugin.

Target layout:
- Keep every skill package at <root>/<category>/<skill>/SKILL.md
- Use lowercase kebab-case for all category folder names (^[a-z0-9]+(?:-[a-z0-9]+)*$)
- Keep each skill's directory name matching its frontmatter \`name\`
- Never modify global ~/.agents/skills/ (other coding agents share it and expect a flat layout)

Steps:
1. Ask me which skills root to reorganize if it is not obvious (typically ~/.config/pi/skills or ~/.pi/agent/skills).
2. Inspect every top-level <skill>/SKILL.md (plus any existing references/, scripts/, and assets/ folders). Read frontmatter names and descriptions only — preserve bodies verbatim.
3. Propose a concise category grouping (roughly 4–8 broad domains such as code, communication, media, ops, research, web) and list every move as <old> -> <category>/<skill>. Check for duplicate skill names and any internal absolute paths that reference the old folder location.
4. Wait for my approval before moving files.
5. Move each skill package cleanly into its category directory, updating only references/paths that pointed directly to the moved directory. Do not delete or rewrite skill instructions.
6. Verify every resulting package has valid YAML frontmatter (matching \`name\`, non-empty \`description\`, non-empty body), valid kebab-case category names, and zero duplicate skill names. Summarize the final tree.`;
