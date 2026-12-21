# Pi Roam

| Plugin                                       | What it adds                                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------------- |
| [PCC](./plugins/codex-conversion/)           | Psychoscript Code and Notebook, patching, media inspection and reasoning controls  |
| [Howaboua Codex](./plugins/codex-provider/)  | ChatGPT sign-in or OpenAI API keys, processing tiers, verbosity and prompt caching |
| [Comms](./plugins/agent-comms/)              | Notes, searchable conversation history, context rollover, Board and `/swarm`       |
| [Nested AGENTS.md](./plugins/subdir-agents/) | Scoped project guidance as the agent reaches new directories                       |
| [Ask](./plugins/ask/)                        | Batched questions, steering replies and manual handoffs in Inbox                   |
| [Skills](./plugins/better-skills-tool/)      | On-demand skill and reference discovery with notices for new skills                |
| [Codex Web Run](./plugins/codex-web-run/)    | Search the web and images, open pages, follow links and find text with Codex       |
| [ChatGPT Sites](./plugins/chatgpt-sites/)    | Manage and deploy ChatGPT Sites from local Git projects                            |
| [Browser](./plugins/browser/)                | Control Chromium and follow the agent’s tab in a live pane                         |
| [GitHub Watch](./plugins/github-watch/)      | Track pull requests, issues and Actions runs from the conversation                 |
| [Imagegen](./plugins/codex-imagegen/)        | Generate and edit images with Codex OAuth or the OpenAI Images API                 |

These are independent Roam plugins. Installing a Pi terminal extension won't load them.

## Check a checkout

Use Bun 1.5.0, Node 26.15.1 or newer and tar on Linux or macOS. Run both commands from the repository root:

```sh
bun install --frozen-lockfile
bun run check:roam
```

The root install covers both terminal extensions and Roam plugins without downloading Roam. The first `check:roam` downloads the stable build pinned in [the release manifest](./scripts/release.json), verifies each archive and unpacks it under `roam/.sdk/`. TypeScript and the plugin checker use that same build. The check doesn't start a server, sign in or change installed plugins.

After setup, run `bun run check` inside `roam/` to repeat the checks without installing dependencies.

## Change logic used by both hosts

Edit `pi/extensions/<name>/src/shared/`. Keep terminal and Roam APIs, storage and UI outside that directory. Chord builds each plugin in isolation, so Roam checks and packing copy the source into `roam/plugins/<name>/shared/`. Don't edit that generated copy. Run `bun run sync:shared` inside `roam/` to refresh it without running checks.
