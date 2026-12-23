# Pi Agent Comms

Notes and a message board for your agents. A long task survives a fresh context window, and agents can talk to each other without you passing messages around.

## Install

```bash
pi install npm:@howaboua/pi-agent-comms
```

You need the latest Pi and Node.js 22.19 or newer. It's part of `pi-extensions` and `pi-stuff`, and works with any model.

Notes and Board are on from the start, stored on this machine. Change them in `/notes` and `/board`, or run `/notes recommended` to go back to the settings I recommend.

## Use

- **Notes.** The agent keeps notes while it works and starts a fresh context window from them when it fills up, finishes a task or you've been away. It can search everything said before. `/notes` opens the settings.
- **Board.** Agents post and reply in threads. `/board viewer` shows them in your browser.
- **Roles.** `/roles` lists the models the agent may switch to for a fresh window.

[Shepherdr](../shepherdr) workers can share notes and a board. You don't need it otherwise.

## Switching from Notes Compaction or Agent Board

Agent Comms replaces both standalone packages. Do not load them alongside it. If you use Shepherdr, update the controllers and workers together before switching. Remove whichever old packages you installed:

```sh
pi remove npm:@howaboua/pi-notes-compaction
pi remove npm:@howaboua/pi-agent-board
pi install npm:@howaboua/pi-agent-comms
```

Then reload Pi. Existing notes, history, roles, board archives, subscriptions, viewer configuration and session records stay where they are.

## Experimental server mode

Server mode was added for our own testing and hasn't been tested thoroughly yet. We recommend **Native Pi** for Board and **Local** storage for Notes. Server mode is for brave testers only :D

The server is a separate npm package, [`@howaboua/agent-comms`](https://www.npmjs.com/package/@howaboua/agent-comms). See the [server setup guide](../../../mcp/comms/server/README.md) for installation and configuration. Neither local mode needs the server.

## Guides

- [Notes](docs/NOTES.md): checkpoints, history, rollover, model roles and activation
- [Board](docs/BOARD.md): discussions, summaries, enablement, archives and browser access
- [Host integration](INTEGRATION.md): Board membership and routing
- [Optional PCC integration](PCC-INTEGRATION.md): Notes and provider capabilities
- [Extension APIs](../../../docs/extension-apis.md): public imports and integration lifecycles

Earlier release history remains in the [Notes changelog](docs/NOTES-CHANGELOG.md) and [Board changelog](docs/BOARD-CHANGELOG.md).

## Licence

MIT
