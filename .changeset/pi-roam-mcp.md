---
"@howaboua/pi-roam-mcp": patch
---

**FEATURES**

- Agents can inspect `mcp.json` file server status (`status`) and send Inbox sign-in cards for HTTP file servers (`ask-sign-in`).
- MCP server `config` now includes transport, sign-in state and non-secret value names, and agents can request API-key or header credentials through a Vault-backed Inbox form (`ask-credentials`).
- Sharing a signed-in MCP server or a place using one now shows a reminder on the Share screen.
- Connected MCP servers advertise their skills into Better Skills when both are installed, while keeping MCP’s human approval gate on load.

**CHANGES**

- Messages from MCP apps reach a busy agent at its next step.
- File listings point to the read action without assuming a particular tool name.

**FIXES**

- MCP resource calls keep the `mcp_resources` name under PCC instead of doubling the prefix to `mcp_mcp_resources`.
