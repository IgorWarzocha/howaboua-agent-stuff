# MCP

MCP servers for Pi Roam with what the current protocol (2026-07-28) and its extensions add: servers can ask you questions, run long jobs, wake the agent with events, publish skills and show apps in the conversation.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-mcp
```

Make a **Howaboua MCP server** in a session, a project or Global, with its web address or the command that starts it. Servers that ask for a sign-in show it in their Settings.

Pi Roam's own MCP servers stay as they are. Add a server to one of the two, not both, or the agent sees its tools twice.

## What servers can do with it

- **Ask you something.** The question appears in the conversation and the Inbox. The tool call waits for your answer, also over a restart of Pi. Servers on earlier protocol revisions can ask too, but their call ends if Pi restarts meanwhile.
- **Run long.** A tool call that becomes a task leaves the agent free after ten seconds. Its result arrives in the conversation when it is ready.
- **Report events.** The agent subscribes to what a server reports and is woken when it happens, also when you have the conversation closed.
- **Bring skills.** You approve each skill before the agent loads it. An approval covers exactly the files you approved: a changed skill asks again.
- **Show apps.** A tool with an app shows it in the conversation. It runs sealed off from Pi and reaches only the sites its server declared. It can write in the conversation or open a page only when you click in it.

## Good to know

- Another address for a server drops its sign-in, approved skills and subscriptions.
- Programs run on This device, as the account Pi runs as. Only people who may use This device can add one.
- Events a server only delivers to a public web address can't be subscribed to.
- Apps get no storage of their own in the browser.
- A server's prompts aren't offered yet.

With [PCC](../codex-conversion/) installed, agents get `mcp_skills`, `mcp_events` and `mcp_tasks` under the same names as in the terminal extension [Pi MCP](../../../pi/extensions/mcp/).
