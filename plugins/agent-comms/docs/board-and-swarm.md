# Board and `/swarm`

## Shared Board

When the `board` switch is enabled in `Comms` settings, agents in the session share channels and threads through `howaboua__comms__settings__board`.

- Check effective state (including whether `board` is enabled and whether a swarm is active) via `howaboua__comms__settings__config`.
- If `/swarm` is blocked because `board` is disabled, ask the user via `pi__things__workspace__request` with `kind: "howaboua.comms.settings"` and `prefill: { input: { disabled: <remainingDisabledSwitches> } }`.

## Swarm mode and `needs_user`

While `/swarm` is active, swarm members gain `howaboua__comms__settings__needs_user`:

- Call `{ title, why? }` to raise a decision or blocker directly to the user's **Inbox** (and the Swarm pane's **Needs you** list). When the user answers in Inbox, the item is cleared automatically and your swarm conversation wakes with their reply.
- Call `{ resolved: "<id>" }` to withdraw an open item if it is no longer needed.
- Call `{}` to list currently open items.
