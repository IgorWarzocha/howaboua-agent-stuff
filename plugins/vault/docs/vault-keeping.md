# Vault Keeping

Keep what you will be glad to find again. A good note brings back what mattered, why it mattered, and how it connects to the rest of the graph.

## Structure

- Start durable notes with YAML frontmatter:

```markdown
---
type: concept
title: Human-readable title
description: One sentence explaining what this note lets people and agents know or do.
tags: [architecture, roam]
aliases: [Short Name]
---
```

- Reuse a consistent `type` vocabulary (`index`, `concept`, `person`, `project`, `decision`, `daily`, `curious`, `reference`).
- Keep one clear owner per subject; connect related notes with `[[wikilinks]]`, section links `[[Note#Heading]]`, block anchors `[[Note#^block-id]]`, or live transclusion `![[Note#Heading]]`.
- Mark reusable paragraphs or decisions with a trailing block anchor (`^key-decision`) so other notes can reference or embed them directly.
- Maintain an `index.md` front door for each active space so both people and agents can traverse the map quickly.
- Put time-stamped sparks, logs, and session notes in daily notes (`vault({ action: "daily", date: "today" | "tomorrow" | "next friday", append: "..." })`) and promote lasting understanding into dedicated concept notes.

## Spaces & Graph Hygiene

- **Global** (`space: "global"`) holds cross-project knowledge, shared people notes, and general references.
- **Self** (`space: "self"`) scopes strictly to your own project and its threads (no outside notes unless you pass `include_connected: true`); `space: "session"` scopes strictly to the current thread.
- **By name** (`space: "Disca"`, `space: "Agent-stuff"`, etc.) filters to that Place and its child threads.
- **Here** (`space: "here"`, default for writes) targets the current Place plus connected cross-space notes on reads.
- Use `vault({ action: "diagnose" })` to catch broken note links, missing `#Headings`, and missing `^block-ids`.
- Use `vault({ action: "unlinked_mentions", path: "..." })` and `link_mention` to turn plain-text references into real graph edges, and `vault({ action: "graph" })` to spot orphan notes and hubs.
