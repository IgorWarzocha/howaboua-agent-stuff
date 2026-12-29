# Disca Pages and Hard Rules

How Disca stores its identity, notes, wake words, and owner-locked rules in Roam Pages while keeping transport state private on disk.

## Owner-locked Hard Rules vs. Working Rules

- **Hard Rules** live on `DiscaKind` (`hardRules`) and are editable only by an admin (`configure` tick, `for: "people"`). They reload live on every turn and supersede Working Rules and chat instructions.
- **Working Rules** live in a Roam Page (`pi.markdown-documents.document`) alongside `Identity`, `Members`, `Curious`, `Emoji`, and `Wake Words`. Both you and people with access to your session can edit those 6 Pages with `pi__markdown_documents__document__read`, `edit`, and `write`.
- `Identity` and `Working Rules` are cached for the current context window so edits do not break the prompt cache. `Wake Words` refreshes on demand with a short timestamp TTL.

## What stays private on disk

- `<home>/.disca/discord.sqlite` (bookmarks, handles, delivery receipts, queue)
- `<home>/.disca/live-assets/` (cached Discord attachments and link index)
- `<home>/.disca/dreams/` (binary, SVG, HTML, image, or video dream artifacts)
- `<home>/.pi/skills/` (starter and custom skills read by `pi.prompt.skills`)

## Migrating an existing disk setup

Existing bots keep reading their local `settings.files` and `wakeWordsFile` until migrated. An admin can run **Import local files to Roam Pages** from Disca's Settings page:

- Copies `DISCA-RULES.md` (into `hardRules`, overflowing past 16,000 characters into `Working Rules`), `DISCA.md`, `TODO.md`, `vault/members/`, `vault/curious/`, `vault/emoji.md`, `vault/wake-words.txt`, and any other `vault/*.md` files into Roam Pages.
- Strict safety limits: absolute folder paths only, symlinks escaping the home folder are rejected, 128 KB per file, 50 files max.
- Idempotent and non-destructive: never overwrites existing Roam Pages or non-empty Hard Rules, and never deletes local disk files.
