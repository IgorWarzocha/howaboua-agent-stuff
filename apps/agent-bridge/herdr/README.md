# Herdr notifications for Dot

[Herdr MCP](./mcp/) runs jobs and records watch history without a relay. Add this listener only to wake Dot through the [private MCP server](../mcp/). A signed `herdr.activity` callback contains a job or watch ID and an outcome. It carries no terminal output and grants no control over Herdr.

The [Herdr coordinator template](./skills/herdr-coordinator/SKILL.md) is for explicit onboarding only. Dot can fetch it with `herdr_skill` and `topic: "setup"`. Keep the completed profile private. Normal tool calls need no skill lookup.

## Install the listener

Use Node.js 24 or newer on the same host as Herdr MCP. From `apps/agent-bridge`, for a fresh systemd user installation:

```sh
umask 077
dest="$HOME/.local/share/agent-bridge/herdr-relay"
mkdir -p "$dest" ~/.config/agent-bridge ~/.config/systemd/user
cp relay/{herdr,inbox,delivery,loopback,protocol}.ts relay/package*.json "$dest/"
(cd "$dest" && npm ci --omit=dev --ignore-scripts)
cp herdr/herdr.env.example ~/.config/agent-bridge/herdr.env
cp herdr/herdr-dot.service ~/.config/systemd/user/
```

Check the Node path in the unit. Fill in the private environment file:

- `HERDR_DB`: absolute path to a new private SQLite file. Keep it across restarts. It holds callback credentials, owner identity and delivery records. Use one listener per database.
- `DOT_HERDR_TOKEN`: random 32-byte hex secret shared only with the private MCP server.
- `HERDR_EVENTS_TOKEN`: independent random 32-byte hex secret shared only with Herdr MCP.

Run `systemctl --user daemon-reload`, then `systemctl --user enable --now herdr-dot`. Without systemd, run `node --env-file=/absolute/path/to/herdr.env herdr.ts` from the installed directory.

## Connect and verify

1. In the private MCP server’s environment, set `DOT_HERDR_URL=http://127.0.0.1:8801` and the matching `DOT_HERDR_TOKEN`. Adjust the port to match `HERDR_PORT`. Keep both listeners on loopback.
2. In Dot, keep or create one webhook subscription for `herdr.activity` with empty arguments. Preserve `DOT_OWNER_ID` if reusing a database. The listener pins the first owner whose callback passes the signed verification challenge.
3. Set `HERDR_MCP_EVENTS_URL=http://127.0.0.1:8802/ingest` and `HERDR_EVENTS_TOKEN` in Herdr MCP's private environment. Adjust the URL if you changed `HERDR_INGEST_PORT`. Keep both settings out of the private MCP server. Restart Herdr MCP using its [setup guide](./mcp/SETUP.md).
4. Check a new job or watched transition in `watch history` and confirm one matching notification in Dot. A subscription count or HTTP receipt alone cannot confirm a wake.

Herdr MCP retries undelivered transitions with the same UUID in `Idempotency-Key`. Without a subscription the listener returns 503. Restore the subscription to resume delivery. Replaying an acknowledged transition after a reconnect does not send another callback. If a response was lost, a retry can reach the receiver with the same webhook ID. Deduplicate by event ID, not by job or watch ID. A watch can report the same outcome again after recovery.
