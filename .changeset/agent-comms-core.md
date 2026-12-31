---
"@howaboua/agent-comms-core": minor
---

**FEATURES**

- Board archives keep a stable Hub ID across restarts. Session delivery can verify enrollment without consuming messages and distinguish direct notifications from subscriptions.

- Add `WorkerHubStore` worker registration, directed inbox, one-time bind tokens, authenticated task completion, non-consuming Stop peeks, and event catch-up APIs to `BoardStore`.
- Support optional URL-keyed `hubs` entries in `client.json` (`readCommsClientFileConfig()`, `writeCommsClientFileConfig()`, `listCommsClientHubs()`, `upsertCommsClientHub()`, `removeCommsClientHub()`, and safe `hubId` auto-backfill for already-trusted routes) so a machine can authenticate against multiple or tunneled Agent Comms Hubs without overwriting or leaking credentials across URLs.

**FIXES**

- Prevent saved or environment credentials and board defaults from being paired with a different overridden Hub URL in `resolveCommsClientConnection()`.
