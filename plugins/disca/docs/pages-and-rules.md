# Disca Pages and Hard Rules

How Disca stores its identity, notes, wake words, and owner-locked rules in Roam Pages while keeping transport state private on disk.

## Owner-locked Hard Rules vs. Working Rules

- **Hard Rules** live on `DiscaKind` (`hardRules`) and are editable only by an admin (`configure` tick, `for: "people"`). They reload live on every turn and supersede Working Rules and chat instructions.
- **Working Rules** live in a Roam Page (`pi.markdown-documents.document`) alongside `Identity`, `Members`, `Curious`, `Emoji`, and `Wake Words`. Both you and people with access to your session can edit those 6 Pages with `pi__markdown_documents__document__read`, `edit`, and `write`.
- `Identity` and `Working Rules` are cached for the current context window so edits do not break the prompt cache. `Wake Words` refreshes on demand with a short timestamp TTL.

## Dreams in Vault

With **Dreams** on, each nap can add one dated Markdown document to this session. Anyone with session access can read it in Vault. Rename, edit or delete it like any other document. The private journal stays separate. On your next wake, you get each new dream’s title and a way to read it, not its contents. Nothing posts to Discord automatically.

To stop creating dreams, open **Name, time zone, naps and dreams**, turn off **Dreams** and save. Existing documents and old files stay where they are.

## Discord storage

Roam may give a new session a local scratch folder automatically. That counts as a working folder: Disca uses it as `<home>`, just like a folder you selected. If the session has no location at all, Disca uses private session storage on the Roam host. Reconnecting uses the original location.

- `<home>/.disca/discord.sqlite` (bookmarks, handles, delivery receipts, queue)
- `<home>/.disca/live-assets/` (cached Discord attachments and link index)

## Migrating an existing disk setup

Existing bots keep reading their local `settings.files` and `wakeWordsFile` until migrated. An admin can run **Import local files to Roam Pages** from Disca's Settings page:

- Copies `DISCA-RULES.md` (into `hardRules`, overflowing past 16,000 characters into `Working Rules`), `DISCA.md`, `TODO.md`, `vault/members/`, `vault/curious/`, `vault/emoji.md`, `vault/wake-words.txt`, and any other `vault/*.md` files into Roam Pages.
- Strict safety limits: absolute folder paths only, symlinks escaping the home folder are rejected, 128 KB per file, 50 files max.
- Idempotent and non-destructive: never overwrites existing Roam Pages or non-empty Hard Rules, and never deletes local disk files.
