# Working on the Roam plugins

New here? Start with [CONTRIBUTING.md](../CONTRIBUTING.md). Other plugins can hook into these through the [API guide](../docs/extension-apis.md#pi-roam-plugins).

## Check a checkout

Use the Node.js version in `.node-version` and the Bun version in `package.json`. From the repository root:

```sh
bun install --frozen-lockfile
bun run check:roam
```

The root lockfile pins the npm SDK for both hosts. The checks run the Roam plugin checker and verify the files npm would pack. They do not start a server or change any installed plugins. See [Publishing a new Roam plugin](./RELEASING.md) for the first release and npm trust setup.

## Change logic used by both hosts

Edit `shared/<name>/` at the repository root for logic shared by one pair. Keep host APIs, storage and UI in their respective packages. Group related host code in subdirectories; only the entry points need to match the plugin manifest.

[The source map](../scripts/shared-sources.mjs) lists every consumer. For example, Web Run and Imagegen both use `shared/codex-http/` on both hosts. Comms and the Codex provider bundle helpers from `shared/agent-comms-core/` and `shared/codex-audio/` respectively, without installing the terminal packages.

Run `bun run sync:shared` at the root to refresh all consumers after an edit. A root `bun install`, package checks and packing also refresh them.

Installing a plugin folder from a source ZIP? Roam skips install scripts for local folders. Before adding the folder, run `bun run sync:shared` at the root of the extracted repository. Published packages already include the shared files.

Treat `pi/extensions/<name>/src/shared/` and `roam/plugins/<name>/shared/` as generated for these pairs. Both packages ship independently, with no imports back into the checkout.

## Measure the prompt and tool discovery

After setup, run `bun run tokens` inside `roam/`. It starts isolated Roam sessions with a local fake provider. The `native` baseline loads all workspace plugins except PCC. Compare it with the `cells`, `notebook` and `off` rows. Turning execution off keeps native Code Mode and applies PCC’s prompt style. The `out-of-scope` row keeps PCC installed but excludes the fake model from its scope.

`standing` adds the rendered system prompt and the JSON array of direct tool schemas, counted with `o200k_base`. It excludes user input and provider framing. Generated IDs and paths can shift totals slightly. `schemas` lists direct tools by name and token count. `signatures` shows the tool signatures printed in the PCC prompt.

`chronological` counts the text of later system notices in the first request, such as the context window and binding inventory. It is separate from `standing`.

Each row’s `inventory` points to a runtime probe in `inventories`. Native sessions list the keys of `tools`. PCC sessions list `ALL_TOOLS` names verified against those keys and put additional keys, including qualified names, in `otherKeys`. Identical inventories share one entry.

`cells` and `notebook` rows also report `discoveryResultTokens`. Each entry counts only the result text the provider receives from one follow-up call. These counts exclude the call itself and do not add to `standing`.

- Compare `api()` with the names from `ALL_TOOLS`.
- Compare `api("things")` and `api("subagents")` with the action lists returned by calling each group with `{}`.
- Compare `api("things","invite")` with the whole `things` contract. The probe looks up the action without creating an invitation.

`text()` can abbreviate large arrays and nested objects. The counts reflect that display, not the size of the underlying schemas. The `JSON.stringify` entry prints every tool name.

To measure a saved first pi-ai request without a runtime probe, run `bun run tokens --request request.json`. The JSON object must contain `messages` with one leading system message.
