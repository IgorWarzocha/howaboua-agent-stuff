# Pi Roam

| Plugin | What it adds |
| --- | --- |
| [PCC](./plugins/codex-conversion/) | Psychoscript Code and Notebook, patching, media inspection and reasoning controls |
| [Howaboua Codex](./plugins/codex-provider/) | ChatGPT sign-in or OpenAI API keys, processing tiers, verbosity and prompt caching |
| [Comms](./plugins/agent-comms/) | Notes, searchable conversation history, context rollover, Board and `/swarm` |

These are independent Roam plugins. Installing a Pi terminal extension won't load them.

## Check a checkout

From the repository root, run `bun run check:roam` with Bun 1.5.0, Node 26.15.1 or newer and tar on Linux or macOS.

The first run downloads the stable build pinned in [the release manifest](./scripts/release.json), verifies each archive and unpacks it under `roam/.sdk/`. TypeScript and the plugin checker use that same build. The check doesn't start a server, sign in or change installed plugins.

After setup, run `bun run check` inside `roam/` to repeat the checks without installing dependencies.
