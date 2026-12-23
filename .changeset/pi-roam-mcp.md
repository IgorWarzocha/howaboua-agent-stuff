---
"@howaboua/pi-roam-mcp": patch
---

- Replace Pi Roam's own MCP plugin with one whose servers can ask you questions in the conversation, run long jobs in the background, wake the agent with events, publish skills you approve, and show interactive apps inline. Questions and jobs survive a restart of Pi. Turn `pi.mcp` off after installing.
- Read this Pi's own `mcp.json`, and let agents ask you to sign in to a server.
- Follow device policy: admins can allow or deny servers under `howaboua.mcp.server`.
