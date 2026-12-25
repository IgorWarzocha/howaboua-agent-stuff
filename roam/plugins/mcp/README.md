# MCP

MCP servers for Pi Roam with what the current protocol (2026-07-28) and its extensions add: servers can ask you questions, run long jobs, wake the agent with events, publish skills and show apps in the conversation.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-mcp
```

It replaces Pi Roam's own MCP plugin. Turn that one off:

```sh
pi-roam plugin off pi.mcp
```

Servers you made with it stay saved but don't run. Make them again here, and sign in again. Turning `pi.mcp` back on brings the old ones back. While both are on, a server in both gives the agent its tools twice.

Make a **Howaboua MCP server** in a session, a project or Global, with its web address or the command that starts it. When a server asks for a sign-in, sign in from its Settings or from the card the agent puts in the conversation.

## Services that want your own app

Some services, such as Slack, only let in apps registered with them. When you sign in to one, Pi asks for yours:

1. Register an app at the service with the return address Pi shows, `http://localhost:3118/callback`. For Slack, Pi opens the page with everything filled in.
2. Enter its **Client ID**, and its client secret if it has one. Slack needs none.
3. Sign in. If you use Pi from another device, the browser ends on a page it can't open. Copy that page's address into Pi.

You can also start with **Sign in → Use your own app**. Pi keeps the app encrypted with the sign-in and uses it again until you sign out. In Slack, Pi only asks for permission to read. Everyone whose agents use the server reads Slack as you, private channels and direct messages included.

Servers in this Pi's own `mcp.json` are read too (`pi-roam paths` shows its folder, `pi-roam config check` what it did with each entry).

## API keys

A server that wants a key gets it as a **header** (web address) or an **environment variable** (program). Add it when you make the server, or in its Settings. Values are kept encrypted, and only their names are shown afterwards.

Pi doesn't send a key anywhere else: another address or command drops them, and a redirect to another site is refused.

In an `mcp.json`, write `headers` or `env` with the values themselves. References like `${API_KEY}` aren't filled in: such an entry is refused. The one exception is `"API_KEY": "${API_KEY}"` in the `env` of a machine's or project's file, whose programs get the machine's variables anyway. OAuth settings are refused too: sign in from Settings instead, also with your own app.

## Servers where a session works

Servers you make are reached from the machine Pi runs on. For servers on the machine a session works on, also over SSH, name them there in an `mcp.json`:

- `~/.config/pi/mcp.json` for every session on that machine.
- `.pi/mcp.json` in a project. This one is off until you turn it on, because its programs start as soon as a session works there.

**Howaboua mcp.json** in Settings has both switches. Opened from a session, it also lists the servers, their problems and their sign-ins.

They can do everything below. Programs run only while their session does, so their events wait until then. A server that is also made in Settings, under the same name and address, is used from there.

## What servers can do with it

- **Ask you something.** The question appears in the conversation and the Inbox. The tool call waits for your answer, also over a restart of Pi. Servers on earlier protocol revisions can ask too, but their call ends if Pi restarts meanwhile.
- **Run long.** A tool call that becomes a task leaves the agent free after ten seconds. Its result arrives in the conversation when it is ready.
- **Report events.** The agent subscribes to what a server reports and is woken when it happens, also when you have the conversation closed.
- **Bring skills.** You approve each skill before the agent loads it. An approval covers exactly the files you approved: a changed skill asks again.
- **Show apps.** A tool with an app shows it in the conversation. It runs sealed off from Pi and reaches only the sites its server declared. It can write in the conversation or open a page only when you click in it.

## Good to know

- Another address for a server drops its sign-in, headers or variables, approved skills and subscriptions.
- Programs of servers you make run on This device, as the account Pi runs as. Only people who may use This device can add one.
- Events a server only delivers to a public web address can't be subscribed to.
- Apps get no storage of their own in the browser.
- A server's prompts aren't offered yet.
- With `pi.mcp` off, Radius's MCP server is off too.
- Device policy applies under the name `howaboua.mcp.server`, with the same `allow` and `deny` rules as `pi.mcp.server`. Rules for `pi.mcp.server` don't cover these servers. The rules look at addresses and commands, not at headers or environment variables.

With [PCC](../codex-conversion/) installed, agents get `mcp_skills`, `mcp_events` and `mcp_tasks` under the same names as in the terminal extension [Pi MCP](../../../pi/extensions/mcp/).
