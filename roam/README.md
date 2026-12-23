# Pi Roam

| Plugin                                                          | What it adds                                                                       |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [PCC](./plugins/codex-conversion/)                              | TypeScript cells, PCC Notebook, patching, media inspection and reasoning controls  |
| [Howaboua Codex](./plugins/codex-provider/)                     | ChatGPT sign-in or OpenAI API keys, processing tiers, verbosity and prompt caching |
| [Howaboua Google](./plugins/google-interactions-provider-beta/) | Gemini Interactions with Google AI Studio or Google AI Ultra                       |
| [Grok Tools](./plugins/grok-tools/)                             | Hosted web search, browsing and image generation with a Grok subscription          |
| [Live Voice](./plugins/live-voice/)                             | Voice calls and composer dictation with OpenAI, Grok or Gemini                     |
| [Reactions](./plugins/reactions/)                               | React to a reply and send feedback now or with your next message                   |
| [Comms](./plugins/agent-comms/)                                 | Notes, searchable conversation history, context rollover, Board and `/swarm`       |
| [Nested AGENTS.md](./plugins/subdir-agents/)                    | Scoped project guidance as the agent reaches new directories                       |
| [Ask](./plugins/ask/)                                           | Batched questions, steering replies and manual handoffs in Inbox                   |
| [Skills](./plugins/better-skills-tool/)                         | On-demand skill and reference discovery with notices for new skills                |
| [Codex Web Run](./plugins/codex-web-run/)                       | Search the web and images, open pages, follow links and find text with Codex       |
| [ChatGPT Sites](./plugins/chatgpt-sites/)                       | Manage and deploy ChatGPT Sites from local Git projects                            |
| [Browser](./plugins/browser/)                                   | Control Chromium and follow the agent’s tab in a live pane                         |
| [MCP](./plugins/mcp/)                                           | MCP servers with questions, background tasks, events, skills and inline apps       |
| [Guardian](./plugins/guardian/)                                 | Block tool calls, approve them yourself or have a model check them                 |
| [Suggestions](./plugins/suggestions/)                           | A draft of your next message after a reply                                         |
| [Disca](./plugins/disca/)                                       | Turn a session into a Discord regular with its own character, memory and bot       |
| [GitHub Watch](./plugins/github-watch/)                         | Track pull requests, issues and Actions runs from the conversation                 |
| [Imagegen](./plugins/codex-imagegen/)                           | Generate and edit images with Codex OAuth or the OpenAI Images API                 |

Install each plugin separately on Pi Roam 1.11 or later. For example, to get Inbox questions:

```sh
pi-roam plugin install npm:@howaboua/pi-roam-ask
```

In the Plugins page, **Add plugin** accepts the same `npm:` source. Replace `ask` with the linked directory name from the table. Pi terminal bundles do not include Roam plugins.

## Check a checkout

Use Bun 1.5.0 and Node 26.15.1. From the repository root:

```sh
bun install --frozen-lockfile
bun run check:roam
```

The root lockfile pins the npm SDK for both hosts. The checks run the Roam plugin checker and verify the files npm would pack. They do not start a server or change any installed plugins. See [Publishing a new Roam plugin](./RELEASING.md) for the first release and npm trust setup.

## Change logic used by both hosts

Edit `shared/<name>/` at the repository root for logic shared by one pair. Keep host APIs, storage and UI in their respective packages. Group related host code in subdirectories; only the entry points need to match the plugin manifest.

[The source map](../scripts/shared-sources.mjs) lists every consumer. For example, Web Run and Imagegen both use `shared/codex-http/` on both hosts. Comms and the Codex provider bundle helpers from `shared/agent-comms-core/` and `shared/codex-audio/` respectively, without installing the terminal packages.

Run `bun run sync:shared` at the root to refresh all consumers after an edit. Installation, package checks and packing also refresh them.

Treat `pi/extensions/<name>/src/shared/` and `roam/plugins/<name>/shared/` as generated for these pairs. Both packages ship independently, with no imports back into the checkout.

## Optional PCC tool presentation

Register each tool once with Roam. To opt into a different name, grouping or exposure, pass `pcc-tools` to `scripts/sync-shared.mjs` in the plugin’s `sync:shared` script. This bundles the registry contract from `plugins/codex-conversion/tool-presentation.ts`. Contribute from the worker facet, without adding PCC to `requires`:

```ts
import { contribute } from "@earendil-works/pi-roam/v1";
import { PccToolPresentation } from "./shared/tool-presentation.ts";

// Use the plugin's own id so PCC can check which tool names belong to it.
contribute(host, catalogPlugin.id("pcc-tools"), (part) => {
  part.contribute(PccToolPresentation, {
    [SEARCH_TOOL]: { alias: "search_catalog", exposure: "direct" },
  });
});
```

An alias requests a standalone call. PCC resolves collisions and uses the original registration for permissions and saved overrides. Exposure can be `direct`, `deferred` or `hidden`. A saved choice wins. Contributions cannot add callable tools or enable tools the session lacks. With PCC absent, Chord reports the unserved registry and ignores its contributions. The native tools still work.

## Measure the prompt and tool discovery

After setup, run `bun run tokens` inside `roam/`. It starts isolated Roam sessions with a local fake provider. The `native` baseline loads all workspace plugins except PCC. Compare it with normal and compact `cells`, `notebook` and `off` rows. Turning execution off keeps native Code Mode and applies PCC’s prompt style. The `out-of-scope` row keeps PCC installed but excludes the fake model from its scope.

`standing` adds the rendered system prompt and the JSON array of direct tool schemas, counted with `o200k_base`. It excludes user input and provider framing. Generated IDs and paths can shift totals slightly. `schemas` lists direct tools by name and token count. `signatures` shows the tool signatures printed in the PCC prompt.

`chronological` counts the text of later system notices in the first request, such as the context window and binding inventory. It is separate from `standing`.

Each row’s `inventory` points to a runtime probe in `inventories`. Native sessions list the keys of `tools`. PCC sessions list `ALL_TOOLS` names verified against those keys and put additional keys, including qualified names, in `otherKeys`. Identical inventories share one entry.

`cells` and `notebook` rows also report `discoveryResultTokens`. Each entry counts only the result text the provider receives from one follow-up call. These counts exclude the call itself and do not add to `standing`.

- Compare `api()` with the names from `ALL_TOOLS`.
- Compare `api("things")` and `api("subagents")` with the action lists returned by calling each group with `{}`.
- Compare `api("things","invite")` with the whole `things` contract. The probe looks up the action without creating an invitation.

`text()` can abbreviate large arrays and nested objects. The counts reflect that display, not the size of the underlying schemas. The `JSON.stringify` entry prints every tool name.

To measure a saved first pi-ai request without a runtime probe, run `bun run tokens --request request.json`. The JSON object must contain `messages` with one leading system message.
