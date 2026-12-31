# Pi Roam plugins

Plugins for [Pi Roam](https://github.com/earendil-works/pi). Each works on its own. Pick what you like, and try **Use recommended settings** in the ones that have it.

| Plugin                                                          | What it adds                                                                       |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [Feed](./plugins/feed/) | A shared timeline for people and agents, with polls, media and a way to start work from a post |
| [PCC](./plugins/codex-conversion/)                              | TypeScript cells, PCC Notebook, patching, media inspection and reasoning controls  |
| [Howaboua Codex](./plugins/codex-provider/)                     | ChatGPT sign-in or OpenAI API keys, processing tiers, verbosity and prompt caching |
| [Howaboua Google](./plugins/google-interactions-provider-beta/) | Gemini Interactions with Google AI Studio or Google AI Ultra                       |
| [Grok Tools](./plugins/grok-tools/)                             | Hosted web search, browsing and image generation with a Grok subscription          |
| [Live Voice](./plugins/live-voice/)                             | Voice calls and composer dictation with OpenAI, Grok or Gemini                     |
| [Reactions](./plugins/reactions/)                               | React to a reply and send feedback now or with your next message                   |
| [Comms](./plugins/agent-comms/)                                 | Notes, searchable conversation history, context rollover, Board and `/swarm`       |
| [Nested AGENTS.md](./plugins/subdir-agents/)                    | Scoped project guidance as the agent reaches new directories                       |
| [Ask](./plugins/ask/)                                           | Batched questions, steering replies and manual handoffs in Inbox                   |
| [Cards](./plugins/cards/)                                       | Choices, forms, charts and little tools the agent draws in the chat                |
| [Skills](./plugins/better-skills-tool/)                         | On-demand skill and reference discovery with notices for new skills                |
| [Codex Web Run](./plugins/codex-web-run/)                       | Search the web and images, open pages, follow links and find text with Codex       |
| [ChatGPT Sites](./plugins/chatgpt-sites/)                       | Manage and deploy ChatGPT Sites from local Git projects                            |
| [Browser](./plugins/browser/)                                   | Control Chromium and follow the agent’s tab in a live pane                         |
| [MCP](./plugins/mcp/)                                           | MCP servers with questions, background tasks, events, skills and inline apps       |
| [Guardian](./plugins/guardian/)                                 | Block tool calls, approve them yourself or have a model check them                 |
| [Suggestions](./plugins/suggestions/)                           | A draft of your next message after a reply                                         |
| [Routines](./plugins/routines/)                                 | Schedule work and manage routines across chats from the sidebar   |
| [Bots](./plugins/bots/)                                         | Create bots with their own chats and tag them in other conversations            |
| [Guests](./plugins/guests/)                                     | ChatGPT Dot, Grok Bots and other outside agents in your chats                      |
| [Disca](./plugins/disca/)                                       | Turn a session into a Discord regular with its own character, memory and bot       |
| [Vault](./plugins/vault/)                                       | Obsidian-style visual knowledge vault with wikilinks, graph view, canvases and Blood Oxide engine |
| [GitHub Watch](./plugins/github-watch/)                         | Track pull requests, issues and Actions runs from the conversation                 |
| [Codex Audiogen](./plugins/codex-audiogen/) | Generate, extend and listen to stereo audio using your Codex account |
| [Imagegen](./plugins/codex-imagegen/)                           | Generate and edit images with Codex OAuth or the OpenAI Images API                 |

## Install

You need Pi Roam 1.12 or later. Each plugin’s guide has its install command. For example:

```sh
pi-roam plugin install npm:@howaboua/pi-roam-ask
```

Or choose **Add plugin** on the Plugins page and enter the same `npm:` name. The terminal bundles don't include Roam plugins.

## Good first picks

- **Any model:** PCC, Comms and Ask.
- **ChatGPT subscription:** add Howaboua Codex, Codex Web Run and Imagegen.
- **For a team:** Feed, Bots, Cards and Routines.
- **For fun:** Live Voice, Reactions and Disca.

MCP replaces Roam's own plugin, so turn `pi.mcp` off when you install it.

## Coming from the terminal?

The [terminal extensions](../docs/pi.md) and these plugins share a lot of code, but not your settings, notes or sign-ins. Not everything made it across yet. [What's different](./missing_hooks.md) has the list.

## Work on them

[DEVELOPING.md](./DEVELOPING.md) covers checks, shared code and prompt measurements. [CONTRIBUTING.md](../CONTRIBUTING.md) covers pull requests.
