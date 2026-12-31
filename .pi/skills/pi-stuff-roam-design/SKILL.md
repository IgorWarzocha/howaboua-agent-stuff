---
name: pi-stuff-roam-design
description: "Read before planning, creating or changing anything in a Pi Roam plugin, including its screens, settings, schemas or code shared with Pi."
---

Load applicable extension-design, codebase-hygiene and interface-craft skills before structural or UI work, and an applicable tool-contracts skill before changing agent-facing text or schemas. Read `roam/plugins/AGENTS.md` and the plugin's own.

Roam already does most of what a plugin needs. The usual failures here: building a second version of it, spreading one job over several screens, and stopping when the code exists but nobody can find or use it.

## Start with what Roam has

1. Write the job as the user would say it: "manage my skills". Settle where they'd look for it, and check whether Roam already shows it. Codex usage and a whole note editor were built twice.
2. Read the task's row in `docs/README.md` of the pinned `@earendil-works/pi-roam` (`roam/plugins/<plugin>/node_modules/@earendil-works/pi-roam`), then the matching recipe in `docs/recipes.md` and the closest built-in under `plugins/`. Some docs that row names aren't shipped; skip those. The package's types decide what exists. Never assume unreleased APIs.
3. New screen, new kind or new settings: tell the user in a few plain lines where it will live, which native parts carry it and what you have to make yourself. Settle that before building. Fixes don't need this.

These come from Roam. Don't build them:

- **Permissions:** grants, roles and Roam's own access requests. No second set of rules on top.
- **Versions, shared editing, comments:** Roam Pages.
- **Place and inheritance:** Global → project → chat, with override and **Disable here**.
- **Storage:** Roam documents and things. A plugin that reads its content from a folder on disk breaks for anyone without that disk. Files belong to repositories and tools outside Roam.
- **Machines:** the conversation's execution environment.
- **Secrets:** `pi.secrets`.

A paired terminal extension decides what the plugin can do, its defaults and which settings exist. Port all of it, or list what's missing and why. A setting it doesn't have needs a reason that only exists in Roam. Its screens and files on disk don't carry over.

Anything an agent reads follows the first rule in `references/agent-setup.md`: no implementation details.

Don't add restrictions, approvals or warnings nobody asked for, on screen or in agent prompts. Judge an edge case by whether someone would really hit it.

Cover the whole family when you support an outside convention. Skills folders meant Claude, Codex, Gemini, Cursor and OpenCode, not the two in this repo.

## Place work where it belongs in Roam

Choose the storage and UI surface by who owns it, who interacts with it, and how long it lasts:

- **Roam Page (`pi.markdown-documents`):** Use when people and/or agents read, edit, comment on, share, or collaborate on the content across desktop and phone (identity, working norms, curated knowledge). Never fall back to loose markdown files on disk when Roam Pages fit.
- **Private plugin state / local continuity files:** Use for internal plumbing and session continuity artifacts humans are not meant to browse or edit (compaction notes, SQLite caches, media downloads). Never turn internal state into user-facing Roam Pages or Things — avoid UI clutter.
- **Workspace Thing (`configuration: true` vs content):** Use configuration Things for place-inheritable settings and Vault-backed credentials (`pi.secrets`); use content Things (with views and `thingMention` / `MentionTypes`) for objects people return to or `@`-reference in chat.
- **Side pane (`SessionParts`):** Use for passive inspection or interaction beside a conversation. Opening a pane must never run a command, spawn a shell, or mutate the underlying object. Omit repeated headings when the tab or phone strip already names the pane.
- **Preferences vs `PiSettings`:** Put per-person defaults in Preferences and install-wide settings (shared ports, server-wide OAuth/admin config) in `PiSettings` (`this-pi`) — never bury a global setting inside individual Thing settings or require raw process env vars when Roam Vault + `PiSettings` can own it.

## Upgrade existing installations

Before changing a schema, trace every stored value, table, kind and remote that embeds it. Even making one field nullable can change all their contracts. Version each affected consumer separately. Use `migrate` for `thingValue`, `evolveTable` for tables and `Kind.evolve()` with `accepts` for kinds held open by Roam.

## Read for the part you touch

- Anything a person sees: `references/screens.md`. Always, for UI.
- Anything agents read, settings they depend on, rules for bots, sign-ins and approvals: `references/agent-setup.md`.
- Moving code to `shared/` or connecting plugins: `references/shared-code.md`.

Sharing a place or thing that exposes outside messaging, accounts, browser profiles, private context or the power to wake agents → contribute to `ShareParts`, slots `share` and `invite`.

Server and worker facets can't import Elanor or React. Keep parsing they share with the page free of both.
