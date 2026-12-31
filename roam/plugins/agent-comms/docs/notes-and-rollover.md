# Notes, history, and context rollover

Inspect effective Comms settings at any time with `howaboua__comms__settings__config` (available even if individual switches are turned off).

## Notes and history

- `howaboua__comms__settings__notes` stores private session-local continuity notes that survive context rollover and `/compact`.
- `howaboua__comms__settings__history` searches and reads earlier messages in the conversation (and active subagents when `shareSubagentContext` is enabled).

## Context rollover

- In an ordinary Roam chat, the main agent must supply `sessionName` when calling `new_context` if it can rename the chat. It can reuse the current title or replace it, including a title you set yourself. Bots, subagents and agents without rename permission omit this argument.
- `howaboua__comms__settings__new_context` starts a fresh context window carrying your saved notes forward. Available when both `notes` and `new-context` are enabled and `newWindowRequests` is `"unrestricted"`.
- Automatic idle rollover, task-boundary reminders, and rollover tail retention are governed by the place's `Comms` settings (`howaboua.comms.settings`).

## Relationship with Roam's built-in context tools (`pi.context`)

Comms and Roam's `pi.context` tools are complementary:

- **`pi.context`** (`search`, `read`, `handoff`) searches across other Roam sessions and conversations or forks a brand-new session via `handoff`.
- **Comms** (`notes`, `history`, `new_context`) manages rolling virtual notes, pre-rollover window history, and same-conversation resets inside the current session.

## Resident memory owners

When a resident agent that manages its own memory and rollover is active on the current session (for example, Disca), Comms automatically yields `notes`, `history`, `new_context`, rollover hooks, and note-save markers while keeping `board` and `/swarm` active. Check `yieldedToResident` in `howaboua__comms__settings__config`.

## Requesting a settings change

To ask the user to enable a disabled Comms switch or adjust rollover policy on a workspace, raise Roam's native thing request:

- Tool: `pi__things__workspace__request`
- Kind: `howaboua.comms.settings`
- Prefill: `{ name: "Comms", input: { disabled: [...] } }` (keep any other switches you want left off)
