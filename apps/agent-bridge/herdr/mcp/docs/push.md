# Receive pane changes

The bridge supports the official [MCP 2026-07-28 subscription protocol](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions) through [TypeScript SDK v2](https://github.com/modelcontextprotocol/typescript-sdk). It does not implement draft webhook proposals.

## Run the receiving client

After installing the bridge's dependencies, set `HERDR_MCP_URL` to its verified endpoint and load the existing bearer token into `HERDR_MCP_TOKEN` in the client process environment. Keep the token out of chat and command history. Then run from the checkout:

```sh
node scripts/watch-panes.mjs
```

The client subscribes and prints the initial directory as one JSON line. Each change triggers another read and line. It sends no input to Herdr and makes no model calls. Ctrl+C closes the subscription. A remote closure or connection error exits unsuccessfully rather than pretending monitoring continues. Restart it to reconnect and read current state. Directory errors arrive as explicit `code`, `message` and `next` documents.

The receiver explicitly selects protocol `2026-07-28`. SDK v2's default client mode is still legacy, so upgrading the package alone does not enable subscriptions. See [scripts/watch-panes.mjs](../scripts/watch-panes.mjs) for the complete SDK client, including coalesced reads and cleanup.

## Subscription contract

1. Register a handler for `notifications/resources/updated`.
2. Call `client.listen({ resourceSubscriptions: ['herdr://panes'] })` and verify that the returned `honoredFilter` includes the URI. The SDK resolves this after the subscription acknowledgement.
3. Read `herdr://panes` immediately, then again when its update notification arrives. A notification invalidates the resource; it does not contain the new directory.
4. Close the subscription when finished. Watch `subscription.closed` for a remote or graceful server closure. On reconnect, subscribe again and read again. There is no replay queue.

The resource contains `{ "code": "ok", "panes": [...], "machines": [...] }`. Each Core terminal has a `pane_id` (`core:tN` locally, `core:<machine-ID>/tN` remotely), a machine, process state, working directory, agent and reported status. Optional labels can be `null`. Machine entries report `id`, `name` and connection `state`.

`list` returns this directory in the tool result’s `stdout`. For the window’s actual spaces, tabs and pane placement, use [app list](app.md) separately.

## Delivery limits

The bridge samples a shared Core directory every two seconds after the preceding observation completes, while subscriptions are open. Core uses `ls` and, when remotes are configured, `machine ls` to resolve permanent IDs. Slow remote lists can omit terminals even while the machine reports connected, so absence does not prove closure. This replaces repeated model tool calls, not all local polling. Slow CLI responses can delay updates. Fast transitions between samples can be missed.

Changes include pane membership, names and reported agent state. They do not include terminal output. Read the pane when you need its screen or history. Reported idle or done still does not prove that a particular message finished. Unknown Core status stays unknown, and a Core program may report only process state.

Up to eight subscription streams share the existing authenticated endpoint. Clients using 2025-03-26 or 2025-06-18 retain tools, resource reads and blocking waits but are not offered subscriptions. Neither this protocol nor the bridge guarantees that a hosted client starts a new model turn when notified. Grok Bot and Cursor support must be verified separately. Keep using blocking waits where the client cannot deliver push updates into the workflow.

For persistent activity without a connected client, use [local watches](watches.md). They use Core events and periodic reconciliation, independently of this directory resource. Read `watch history` after reconnecting.

ChatGPT's [MCP Events integration](https://developers.openai.com/plugins/build/mcp-events) is separate. The optional [Agent Bridge listener](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/apps/agent-bridge/herdr) signs outbound webhooks for Dot through a private MCP subscription. Do not give the listener or the subscribing client your MCP control token. A successful MCP connection or webhook receipt does not establish an actual Dot wake.
