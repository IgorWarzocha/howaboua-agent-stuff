# Pi MCP

MCP servers in Pi with what the current protocol (2026-07-28) and its extensions add. It keeps Pi's own `mcp.json`, `/mcp`, sign-in and tool exposure, and takes over the connection underneath.

```bash
pi install npm:@howaboua/pi-mcp
```

Requires Pi 1.12 or newer. Pi says at startup that its built-in `mcp` extension was replaced. To silence that, add `"extensions": ["-builtin:mcp"]` to Pi's settings.

Your servers stay in `mcp.json`, as [Pi's MCP guide](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md) describes. Nothing in it needs to change.

## What servers can do with it

|                       |                                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ask you something** | A tool can stop to ask you for details or a confirmation, or send you to a web page. You see your answers again before they are sent. The tool's time limit stands still meanwhile.                                 |
| **Run long**          | A tool call that becomes a task leaves the agent free after ten seconds. The result arrives as a message when it is ready, also after you restart Pi.                                                               |
| **Report events**     | The agent subscribes to what a server reports, such as a new email or a failed build, and is woken when it happens. Subscriptions continue after a restart from where they stopped, if the server keeps its events. |
| **Bring skills**      | The agent sees the skills servers publish and loads one when it fits. You approve each skill first. Approving a version covers exactly those files: a changed skill asks again.                                     |
| **Show apps**         | Tools with an app open it in your browser: charts, forms, maps. An app runs sealed off from Pi and from other servers' apps, and reaches only the sites its server declared.                                        |
| **Offer prompts**     | A server's prompts are commands: `/<server>:<prompt>`.                                                                                                                                                              |

Servers on earlier revisions keep working. They can ask you things and show apps too. Tasks, events and skills need a server on the current revision that offers them.

## Commands

| Command                         |                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------- |
| `/mcp`                          | Pi's server manager: sign in, reconnect, enable, change exposure              |
| `/mcp-apps`                     | Open this session's apps                                                      |
| `/mcp-apps open`, `link`, `off` | Open apps by themselves (the default), wait for `/mcp-apps`, or turn them off |
| `/mcp-activity`                 | See running tasks and subscriptions, and stop one                             |

## Good to know

- Apps open on this machine. Over SSH, use `/mcp-apps off`.
- An app sends a message or opens a page only when you click in it. Otherwise Pi asks you first.
- Events a server only delivers to a public web address can't be subscribed to.
- The setting for apps and the skills you approved are in `mcp-extensions.json` in Pi's agent directory.

## Licence

MIT
