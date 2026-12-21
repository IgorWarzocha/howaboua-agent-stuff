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

## Measure the prompt and tool discovery

After setup, run `bun run tokens` inside `roam/`. It starts isolated Roam sessions with a local fake provider. The `native` baseline loads all workspace plugins except PCC. Compare it with normal and compact Code, Notebook and `off` rows. Turning execution off keeps native Code Mode and applies PCC’s prompt style. The `out-of-scope` row keeps PCC installed but excludes the fake model from its scope.

`standing` adds the rendered system prompt and the JSON array of direct tool schemas, counted with `o200k_base`. It excludes user input and provider framing. Generated IDs and paths can shift totals slightly. `schemas` lists direct tools by name and token count. `signatures` shows the tool signatures printed in the PCC prompt.

Each row’s `inventory` points to a runtime probe in `inventories`. Native sessions list the keys of `tools`. PCC sessions list `ALL_TOOLS` names verified against those keys and put additional keys, including qualified names, in `otherKeys`. Identical inventories share one entry.

Code and Notebook rows also report `discoveryResultTokens`. Each entry counts only the result text the provider receives from one follow-up call. These counts exclude the call itself and do not add to `standing`.

- Compare `api()` with the names from `ALL_TOOLS`.
- Compare `api("things")` and `api("subagents")` with the action lists returned by calling each group with `{}`.
- Compare `api("things","invite")` with the whole `things` contract. The probe looks up the action without creating an invitation.

`text()` can abbreviate large arrays and nested objects. The counts reflect that display, not the size of the underlying schemas. The `JSON.stringify` entry prints every tool name.

To measure a saved first pi-ai request without a runtime probe, run `bun run tokens --request request.json`. The JSON object must contain `messages` with one leading system message.
