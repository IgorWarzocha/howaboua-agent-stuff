# Changelog

## [0.2.0]

**BREAKING**

- Needs Pi Roam 1.12 or newer. Update Roam first.

**FEATURES**

- Sign in to services that only accept apps you registered yourself, such as Slack. Pi asks for the app's Client ID when it's needed, or pick **Use your own app** under **Sign in**. For Slack, Pi opens the page for a new app with everything filled in.

## [0.1.0]

- **First release.** MCP servers that do what the current protocol allows. It replaces Roam's own MCP plugin.

  - Servers can ask you questions, run long jobs in the background, wake the agent when something happens, publish skills you approve and show apps in the conversation.
  - Add servers in Settings, or use the `mcp.json` files on the machine a session works on, also over SSH.
  - API keys are kept encrypted and only sent to the server they belong to.
  - Turn `pi.mcp` off after installing.
