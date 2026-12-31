# Routines

Routines run scripts or agent prompts on a schedule or in response to session-scoped events, staying quiet until there is something worth reporting.

## Tools

- `howaboua__routines__tools__save`: Create or replace a routine. Runs any script once immediately before saving (its initial output is returned to you, not shown to the user, and its returned `memory` is kept).
- `howaboua__routines__tools__list`: Inspect all routines in the current session, or pass `{ name }` for full script, prompt, memory, and recent runs.
- `howaboua__routines__tools__pause` / `resume` / `run` / `remove`: Control saved routines in the current session.

## Schedules

- **Intervals**: `every 5m`, `every 30m`, `every 2h`, `every 1d` (minimum 5m with a script, 15m for prompt-only).
- **Calendar**: `daily 09:00`, `weekdays 09:00`, `mon,thu 17:30` (optional IANA `zone`).
- **One-shot**: `in 10m`, `at 2027-01-05T09:00`.
- **Event triggers**: `on <source>:<topic>` with exact match or trailing `*` prefix (for example `on github:owner/repo#42` or `on github:owner/repo*`). Events are strictly scoped to the owning session.

## Script Contract

Scripts run as an async function body receiving `(memory, event)` with zero model tokens:

- `memory`: JSON value returned by the previous run (`{}` on first run; max 64 KB).
- `event`: `{ source, topic, summary, payload }` on event-triggered runs, or `null` on timed runs and the initial `save` trial run.

Return nothing (or `{ memory }`) to stay quiet, or return an object with:

- `post`: Markdown posted directly to the chat (no model turn).
- `wake`: Compact summary text handed to the agent along with `prompt` (runs aside by default, or in chat with `in_chat: true`). Use short IDs or SHAs and brief lines instead of raw dumps.
- `feed`: Text to publish to a shared feed when available (`postTo: "chat" | "feed" | "both"`).
- `card`: Optional `{ code, title? }` interactive card payload (≤ 32 KB code, ≤ 120 char title) attached to the published feed post.
- `links`: Optional array (≤ 5) of `{ label, url }` (`http://` or `https://`) links attached to the published feed post.
- `memory`: Replaces stored JSON memory.
- `done: true`: Stops future runs (for timed routines, never schedules again; for event routines, pauses the trigger).

Keep routine `prompt` text terse and `{ wake }` payloads short, especially with `in_chat: true`, because every wake appends both to the conversation context. Throw when an upstream source is unreachable or unexpectedly empty so failures surface instead of looking quiet.

An in-chat wake can interrupt a Persistent wait in the same chat. If the routine asks for silence, keep its result quiet and continue the original task. If you still need to wait, sleep again for the time left.

## Suggesting Routines

Pass `suggest: "<one-sentence reason>"` on `save` to propose an unrequested routine via the user's Inbox. It stays paused until approved; declined suggestions are not re-suggested unless the user asks.
