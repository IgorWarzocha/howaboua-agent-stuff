# Pi Shepherdr

One agent in charge, as many workers as you need, each in its own [Herdr](https://herdr.dev) terminal where you can watch, talk to them or take over.

In Rex, workers start in minimized floating layers in the current tab, leaving the tiled layout and zoom alone. Choose `new_tab` for a separate tab or `new_workspace` for a separate remote Rex session.

## Install

```bash
pi install npm:@howaboua/pi-shepherdr
```

You need the latest Pi, Node.js 22.19 or newer and Herdr Core 0.1.18 or newer. Run Pi in a Core terminal, through `hc` or a connected Herdr app.

## Use

Ask for it: "have an explorer look into this", "get this reviewed", "split this over three workers". The agent starts them, carries on and hears when one is done, stuck or failed. It can also wait for the answer when it needs it first.

Workers are ordinary Pi sessions. Type in their terminal and they listen to you too. When their boss quits, they quit, unless they were started to outlive it. A closed worker can be picked up again where it stopped.

- `/herdr` opens the control panel: settings, machines and their status.
- `/herdr close-idle` closes this session's workers that have nothing to do.
- `/swarm <task>` has several workers talk to each other in one thread.
- `/mode <name>` switches every agent to another set of models.

With [Pi Codex Conversion](../codex-conversion), `agents` is available in cells too.

## Profiles

You start with three:

- `general` implements a task and delegates further only when you authorised it
- `explorer` investigates without changing anything
- `reviewer` reviews a change without editing it. The agent waits for its answer

All three use `openai-codex/gpt-6.3-astra` with `low` thinking. Change that if you use another provider.

They're yours to edit, in `~/.pi/agent/shepherdr/profiles/<name>/`. Add a folder to make a new kind of agent, or delete one to get rid of it. Updates never overwrite them.

```json
{
	"description": "Read-only dependency review",
	"model": "provider/model",
	"thinking": "high",
	"prompt": "prompt.md",
	"accepts": ["base"],
	"pi_args": []
}
```

- `blocking`: `true` always waits for the answer, `false` never does. Leave it out and the agent decides.
- `share_context`: `false` keeps this profile's notes and history to itself.
- `prepare`: a module that writes the worker's first message, such as the bundled reviewer's.

Remote Herdr Core launches always use Pi. The role name must exist on both machines, but the controller can use a different harness locally. The target's Pi `profile.json` supplies `model`, `thinking` and `pi_args`, not the controller's active mode. The controller prepares the task and decides whether to wait. Either profile can disable context sharing. A missing or non-Pi target profile stops the launch before a terminal opens.

## Model modes

Define global model presets in `~/.pi/agent/shepherdr/modes.json` and switch with `/mode [name|off|status]` or the **Model mode** setting in `/herdr`.

```json
{
  "providers": { "alt": "provider-id" },
  "modes": {
    "uniform": { "description": "One model everywhere", "all": "provider/model:low" },
    "split": {
      "main": "provider/model:low",
      "profiles": { "reviewer": "$alt/model-b:high", "*": "$alt/model-a:high" },
      "roles": { "orchestrator": "$alt/model-b:high", "*": "provider/model:low" }
    }
  }
}
```

Targets accept `"provider/model:reasoning"` strings or `{ provider, model, reasoning, contextWindow? }` objects, with optional `$alias` provider variables (overridable per switch via `/mode <name> alias=provider`) and `"*"` wildcards. Profile targets also accept external harness prefixes (`agy/<model>:<effort>`, `claude/<model>:<effort>`) and harness-scoped wildcards (`"pi/*"`, `"agy/*"`, `"claude/*"`). Active selection is stored in `~/.pi/agent/shepherdr/active-mode.json` and overlays profiles and Agent Comms roles (when loaded) at runtime without mutating `profile.json` or `model-roles.json`.


## Notes and Board

Install [Agent Comms](../agent-comms) in every Pi that takes part. Then:

- **Board** lets workers discuss things in threads. Native Pi workers share the root session’s Board. In Server mode each worker needs its own connection to the same Hub and Board. A working terminal connection alone isn’t enough.
- **Share subagent context** in `/notes` lets workers read each other's notes and history. New workers follow the setting.
- An agent you started yourself can join later. Ask for it to be attached. In Server mode, attach before its first task unless it is already pinned to the same Hub and Board.

For Server mode, [configure the Hub on each machine](../../../mcp/comms/server/README.md#workers-on-other-machines). When a Claude Code or Antigravity worker joins a shared thread, you’ll see a short verification reply before it receives the assignment. If verification fails, check both the session hook and the MCP server on that machine.

### Swarms

Run `/swarm <task>` in a saved session. Your agent divides the work, and its workers get one thread to talk in. In that thread they can wake each other by name. Closing the thread or `/swarm stop` ends that, without stopping anyone.

`/swarm` without a task opens the board:

| Key | |
| --- | --- |
| **Tab** | Switch between posts, message and members |
| **↑ ↓**, **Enter**, **Space** | Select, open details, expand a post |
| **p**, **f**, **z** | Filter by member, follow new posts, zoom |
| **o** | See what a worker is doing |
| **m** | Message a worker directly |
| **g** | Look at a worker's terminal, in the Herdr app |
| **Esc** | Back to the chat. The swarm goes on |

## Other machines

Open `/herdr` → **Connections** and add a machine by its SSH name. It needs Node.js, Herdr Core and Shepherdr too. After that, ask for a worker "on" that machine.

If a machine drops, open **Status** and choose **Refresh and reconnect**. If it wants a login, run `hc machine login <name>`.

## Let agents run slash commands

An agent can use Pi's own commands on another session, such as `/reload`, `/model` or `/compact`. For an extension's commands you have to say yes first. **Settings → Agent commands** shows the file, normally `~/.pi/agent/pi-shepherdr.json`:

```json
{
	"extensionCommands": {
		"my-command": "Run my custom extension action"
	}
}
```

A project can't grant this.

## Read more

- [The agents tool in detail](./docs/agents-tool.md)
- [Building on Shepherdr](./docs/integration.md)

<details>
<summary>Coming from the older Herdr TUI?</summary>

Current Shepherdr is Core-native and is not backward-compatible with the legacy Herdr TUI. Shepherdr 0.2.27 was the last release supporting it. Its [source is available for forks](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/5ede06bdc32da2b513f0709966af1f32908f243c/packages/pi-shepherdr), but the legacy version is unmaintained.

Update and restart controllers and workers together. The older Herdr backend, SSH bridge, machine catalogue and legacy environment overrides are no longer used. Existing Herdr TUI sessions cannot migrate to Core. Start fresh Core terminals and configure remote machines with `hc machine add` on the host running Pi.

When switching from the older TUI or another Core namespace, explicitly select the agents you want to watch again. Saved addresses from the previous namespace are not transferable.

</details>

## Licence

MIT
