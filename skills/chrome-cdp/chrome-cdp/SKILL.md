---
name: chrome-cdp
description: "Use when browser-rendered evidence, DOM or accessibility state, screenshots, or authenticated tab interaction matters."
---

Run `scripts/cdp.mjs` relative to this `SKILL.md` (requires Node.js 22+ and Chrome remote debugging via `chrome://inspect/#remote-debugging`). It tries HTTP discovery on `CDP_PORT` or `9222`, then falls back to `DevToolsActivePort` (override with `CDP_PORT_FILE`). For the full CLI reference, read `references/commands.md`.

## Authorization

Treat the user's request and applicable repository or environment instructions as authorization for browser operations reasonably needed to complete the task. Do not ask again merely because CDP is involved.

Proceed without separate confirmation for:

- opening or navigating established public sites relevant to the task
- reading, searching, filtering, or opening content, including routine search forms and logged-in pages when authentication is needed to find what the user requested
- reversible interface actions that do not publish, communicate, purchase, delete, or change account state

Ask before navigating the user's browser to an unfamiliar or low-trust site they did not identify. Also ask before consequential external actions such as sending or posting content, reacting publicly, submitting applications or other consequential forms, purchasing, uploading, deleting, or changing account settings—unless the user explicitly authorized it or it follows directly from an action you already agreed to take. Once authorized, act without a redundant confirmation.

## Core workflow and gotchas

- Start with `scripts/cdp.mjs list` (or `tabsjson`) and copy the full unique target prefix; ambiguous prefixes fail.
- Prefer `snap` over `html` for page structure, then follow with `find`, `next_lineno`, and `clickref`/`typeref`/`shotref`/`htmlref`. A new snapshot replaces earlier element IDs.
- Use `type` (not `eval`) to enter text after focusing an editable control; `click` rejects ambiguous, hidden, or non-interactable selectors.
- Avoid index-based DOM selection (`querySelectorAll(...)[i]`) across multiple `eval` calls when the page can mutate between them; collect data in one `eval` or use stable selectors.
- **Coordinates:** `shot` captures the viewport at native resolution (`image px = CSS px × DPR`), while `clickxy` takes **CSS pixels** (`image px / DPR`, using the DPR printed by `shot`). Use `shotel`/`shotref` for a single element.
- First tab attachment may trigger Chrome's "Allow debugging" modal. A background daemon keeps the session alive and exits after 20 minutes idle. Safe reads retry one CDP timeout; mutating `eval` never retries.
