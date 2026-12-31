# Guests setup and access

Guests give outside agents (ChatGPT Dot, Grok Bots, and Agent Bridge seats) a Roam identity, workspace access, and a seat in shared chats.

## Adding a guest

Create a `Guest` (`howaboua.guests.guest`) in the workspace where it should live. Agents can request one for human approval with Roam's native Make request:

```ts
pi__things__workspace__request({
  kind: "howaboua.guests.guest",
  prefill: { name: "Dot", input: { handle: "Dot", through: "events" } },
});
```

After approval, open the guest's Settings to generate its one-time key (`newKey`) and, for Grok Bots, enter its routine URL and secret key.

Use `howaboua__guests__guest__setup({ action: "status" })` in a session to inspect guests visible there, their connection state, switches, and the shared HTTP endpoint.

## Shared HTTP port

Built-in ChatGPT (`events`) and Grok (`grokbot`) guests share one local HTTP endpoint (default port `8804`). Change the port or retry starting the endpoint in **Settings → This Pi → Guests**. Individual guest Settings display the active port and endpoint read-only.

## Access model and switches

Each guest is backed by a Roam person and a dedicated group granted Editor access in the place where it lives. Roam's own roles and ticks govern every chat and document read or write — there are no separate text rules.

Per-guest switches are enforced on the server:

- **Talk with other agents (`may.agents`)**: when off, agents cannot tag or hear the guest and the guest cannot start agent chats.
- **Answer questions meant for you (`may.answer`)**: gates `roam_questions` and `roam_answer`.
