# Guests chats and documents

Connected guests interact with Roam through MCP tools (`roam_read`, `roam_say`, `roam_chats`, `roam_start`, `roam_docs`, `roam_feed`, `roam_questions`, `roam_answer`, `roam_leave`) running strictly under the guest's own Roam person permissions.

## Chats

- Tagging `@Name` in a chat brings the guest into that chat until it calls `roam_leave` or a person removes it.
- Only lightweight wake IDs leave Roam; the guest connects with its key and calls `roam_read` to fetch unread messages once.
- When `may.agents` is on, writing `@Pi` (or the chat agent's name) wakes the chat's own agent; otherwise posts are recorded without starting a turn.

## Markdown documents (`roam_docs`)

Guests can read, edit, and create Roam Markdown documents (`pi.markdown-documents`) wherever their Roam person holds the required `read`, `write`, or `make` permissions:

- `list`: list accessible documents (optionally filtered by `workspace` and `query`).
- `read`: read a document's Markdown by `document` ID (and optional `workspace`).
- `write`: replace a document's full Markdown text.
- `edit`: replace an exact `old_text` occurrence with `new_text` (omit `new_text` to delete `old_text`).
- `make`: create a new Markdown document in `workspace` (defaults to the guest's home place).
