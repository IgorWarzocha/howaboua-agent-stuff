---
"@howaboua/pi-roam-mcp": patch
---

- Replace Pi Roam's own MCP plugin with one whose servers can ask you questions in the conversation, run long jobs in the background, wake the agent with events, publish skills you approve, and show interactive apps inline. Questions and jobs survive a restart of Pi. Turn `pi.mcp` off after installing.
- Use the servers of `mcp.json` files where a session works, also on machines over SSH: the machine's own file, and a project's once you turn it on.
- Read this Pi's own `mcp.json`, and let agents ask you to sign in to a server.
- Give a server API keys as headers or environment variables. They are kept encrypted and never sent to another address.
- Follow device policy: admins can allow or deny servers under `howaboua.mcp.server`.
- Only the conversation that started a job can wait for or cancel it. Retry undelivered events before removing an ended subscription.
- Keep tracking accepted jobs when an early status check fails. Older servers can ask questions on consecutive calls without waiting for the previous result to expire. If you stop waiting, the result goes to the conversation.
