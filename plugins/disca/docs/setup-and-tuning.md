# Disca Setup and Tuning

Use `disca_setup` in Roam to create starter Pages, inspect effective configuration, connect to Discord, or tune operational settings.

## Actions on `disca_setup`

All `disca_setup` actions are Roam-only and refused on Discord turns.

- `{}` — returns the step-by-step setup guide.
- `action: "pages"` (alias: `"files"`) — ensures the 6 starter Roam Pages exist in this session and adds missing starter skills under `.pi/skills/` when a working folder is present.
- `action: "connect"` — raises a human-approved `ConnectRequest` form where the admin pastes the bot or shared-gateway secret into Roam's vault and reviews Hard Rules.
- `action: "status"` — returns the full non-secret effective configuration (`name`, `timeZone`, `naps`, `dreams`, `afterNapSet`, `contextTokens`, `threads`, `side`, `discord`, `hardRulesSet`, `pages`, `saved`) plus live connection status and any missing setup items.
- `action: "tune"` — updates safe operational knobs on the home session's `DiscaKind`.

## What `tune` may change

Allowed fields (`TuneSettings`):

- `timeZone`, `naps`, `dreams`, `contextTokens`
- `threads`: `separate`, `contextTokens`, `quietMinutes`
- `discord`: `statusText`, `statusType`, `wakeMin`, `wakeMax`, `aliases`

`tune` never touches Hard Rules, secrets, `enabled`, `connection`, `ownerId`, `dmUserId`, allowed users/channels, `channelPolicy`, bridge settings, `afterNap`, `side` model, or attachment/queue limits.

## Core tools stay bound

Disca does not expose `switchesTools` on `DiscaKind`. Core memory, Discord, thread, mood, and nap tools remain bound to the Disca session so an agent cannot switch off its own social or memory tools.
