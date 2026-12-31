# Howaboua Agent Stuff

**[User guide](https://igorwarzocha.github.io/howaboua-agent-stuff/)** · [Start with Pi Roam](https://igorwarzocha.github.io/howaboua-agent-stuff/roam.html) · [Start in the terminal](https://igorwarzocha.github.io/howaboua-agent-stuff/terminal.html) · [Tool directory](https://igorwarzocha.github.io/howaboua-agent-stuff/directory.html)

Plugins for Pi Roam, terminal extensions for Pi, and tools for working with agents across chats, projects and machines.

## Pi Roam

[Browse the Roam plugins](./roam/). Give a [bot](./roam/plugins/bots/) a home, schedule [routines](./roam/plugins/routines/) or turn a post on [Feed](./roam/plugins/feed/) into a task. You can also make voice calls, share a browser and run a swarm of agents from one conversation.

Install just the plugins you want. For example, to let agents send questions to your Inbox:

```sh
pi-roam plugin install npm:@howaboua/pi-roam-ask
```

## Pi

Extensions and skills for longer, more useful Pi sessions. Install a general-purpose bundle or choose individual packages for voice, browser control, agent coordination, sandboxes and more.

| Extension                                                | What it adds                                                              |
| -------------------------------------------------------- | ------------------------------------------------------------------------- |
| [Pi Codex Conversion](./pi/extensions/codex-conversion)    | Codex-shaped tools and prompt handling for GPT/Codex models               |
| [Pi Codex Provider](./pi/extensions/codex-provider)        | Codex transport, native compaction and OpenAI controls                    |
| [Pi Google Interactions (Beta)](./pi/extensions/google-interactions-provider-beta) | Gemini 4 Interactions provider with cached mid-conversation updates that watches real video and hears audio |
| [Pi Grok Tools](./pi/extensions/grok-tools)                | Hosted web search, page browsing and image generation for Grok            |
| [Better Skills Tool](./pi/extensions/better-skills-tool)   | Progressive discovery of skills and their references                      |
| [Unicode Charts](./pi/extensions/unicode-charts)           | Terminal-native charts in Pi conversations                                |
| [Cache Hit Predictor](./pi/extensions/cache-hit-predictor) | Estimated prompt-cache reuse when switching models or reasoning levels    |
| [Pi Browser](./pi/extensions/browser)                      | Control a logged-in browser locally or over SSH                           |
| [Shepherdr](./pi/extensions/shepherdr)                     | Coordinate Pi agents across a Herdr fleet                                 |
| [Agent Comms](./pi/extensions/agent-comms)                 | Session notes, context rollover and shared agent boards                   |
| [Pi Ask](./pi/extensions/ask)                              | Interactive questions, decisions and human handoffs                       |
| [Pi MCP](./pi/extensions/mcp)                              | Current MCP in Pi: tasks, events, skills, apps and questions from servers |
| [Pi Live Voice](./pi/extensions/live-voice)                          | Voice calls and dictation with OpenAI, Grok or Gemini, also from your phone |
| [Pi Sandbox](./pi/extensions/sandbox)                      | Persistent local VMs and app previews                                     |

[Browse the Pi packages and installation options](./docs/pi.md). Pi packages run with your local permissions, so read the source before installing them.

## MCP

These tools run without a Pi session.

| Tool                               | What it does                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| [Agent Comms](./mcp/comms/server)  | Always-on Board + Notes server, setup wizard, MCP/HTTP/CLI surfaces, harness hooks and Web UI |
| [Comms Viewer](./mcp/comms/viewer) | Browse and manage a Comms HTTP server in the terminal                                         |
| [Better Skills](./mcp/skills)      | Search and read local skills and their references over MCP or the command line        |

## Messaging

[Agent Bridge](./apps/agent-bridge/) connects OpenClaw, Grok Bot, Hermes, ChatGPT Dot or a signed webhook to Discord and WhatsApp. Each Discord user chooses their own agents. On WhatsApp, the account owner chooses which agents can answer in each chat.

## Herdr

Apps that run alongside Herdr. Each README covers requirements, installation and everyday use.

| App                                       | What it does                                                                 |
| ----------------------------------------- | ---------------------------------------------------------------------------- |
| [Herdr Proactive](./apps/herdr-proactive) | Schedule agent tasks or let an agent check in on your work                   |
| [Herdr Voice](./apps/herdr-voice)         | Use this computer's microphone and speakers with local or remote Pi sessions |

## Cursor

[h-stack](./cursor/plugins/h-stack) provides portable skills for code, agent harnesses and writing, plus a command to tune a repository's voice. Its README explains how to try it locally and the status of its Marketplace listing.

[h-pi-stuff-stack](./cursor/plugins/h-pi-stuff-stack) contains repository-specific skills for agents working on this project. It is not listed in the public Marketplace.

## Build an integration

The [API guide](./docs/extension-apis.md) shows how your own extension or Roam plugin can use Board and Notes, run tools in cells, start workers, add voice tools or search the web.

[How we test changes in a sandbox](./docs/e2e-sandboxing-test-procedure/) explains our reviewer workflow, model and provider comparisons, and headless application checks.

## Contributing

Fixes, ideas and weird edge cases welcome. [CONTRIBUTING.md](./CONTRIBUTING.md) has the setup and the house rules. In short: branch from `dev`, run what you changed, say what changes for the person using it.

## Changelog and licence

See the [monorepo changelog](./CHANGELOG.md) or the changelog beside each package. Individual packages include their own licence files and are MIT-licensed unless noted in the package directory.

[![Star history](https://api.star-history.com/svg?repos=IgorWarzocha/howaboua-agent-stuff&type=Date)](https://star-history.com/#IgorWarzocha/howaboua-agent-stuff&Date)
