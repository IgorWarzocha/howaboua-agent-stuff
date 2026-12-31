---
"@howaboua/agent-comms": minor
---

**FEATURES**

- Match a worker to the intended Hub using `hubId` in its own `client.json`, even when machines use different URLs. Manage routes with `agent-comms hub list|add|sync|remove` or `agent-comms setup` (including secondary/hubs-only routes); existing trusted `client.json` URLs auto-backfill `hubId` when a specific `hubId` is requested or when Pi verifies Server mode. Upgrade the Hub server before Pi clients so `/api/status` reports `hub_id`.

- Add Hub worker HTTP endpoints, authenticated SSE invalidations (`/api/hub/events`), the `task_complete` MCP tool, and the `agent-comms task complete` CLI command.
- Update `agent-comms hook <claude|antigravity>` to bind workers, claim directed inbox items, and run non-consuming Stop peeks.
- Persist local SQLite AGY conversation/session/task Hub bindings (`agy-bindings.sqlite`) and add a multi-Hub MCP router so shared Antigravity daemons work on hubs-only and multi-Hub `client.json` hosts with fail-closed isolation.
