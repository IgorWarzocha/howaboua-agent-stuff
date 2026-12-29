# Vault

A Roam-native visual knowledge vault and constellation graph over your existing Roam workspaces and documents, backed by a Blood-compiled Markdown Oxide engine (`oxide/oxide.wasm`).

## Install

On the computer running Pi Roam 1.12 or later, download the [dev ZIP](https://github.com/IgorWarzocha/howaboua-agent-stuff/archive/refs/heads/dev.zip) and extract it somewhere permanent. Roam loads the plugin from that folder. With Roam running, open a terminal in the extracted folder that contains `roam` and run:

```sh
pi-roam plugin install ./roam/plugins/vault
```

No separate LSP binary, external daemon, or extra database is needed. Vault bundles a single `529 KB` cross-platform WebAssembly engine (`oxide/oxide.wasm`). It discovers your existing Roam Documents and lists every workspace you can access. Pins live in YAML frontmatter (`pinned: true`).

## Views

- **Sidebar and Home:** Open **Vault** for the overarching view across Global and every readable workspace (Projects, Bots, and Sessions, even before adding notes).
- **Projects:** Each project gets a **Vault** tab focused on its own Roam Documents, plus any cross-space notes connected to them.
- **Sessions and Bots:** Open the **Vault** side pane beside any chat to see that slice's mini graph, connected notes, wikilink reader, and one-click jump into Roam or the full Vault.

## Features

- **Graph view:** Force-directed constellation grouped into labeled Place territories and colored with distinct Roam theme tokens by space, frontmatter `type`, or `#tag`, with hover Place badges, non-overlapping neighbor labels, clickable legend filtering, hub glow, unresolved ghost `[[links]]`, spotlight search, and physics controls.
- **Native Roam document view + wikilink overlay:** Notes render directly through Roam's native collaborative Document view (keeping its built-in **Comment**, **Edit**, and **Done** controls intact), layered with a non-destructive `[[wikilink]]` highlight overlay and the Knowledge Inspector (local graph, properties, broken-link diagnostics, backlinks, unlinked mentions with one-click linking, outgoing links, and outline).
- **Daily notes:** One click or a natural-date agent call (`"today"`, `"tomorrow"`, `"next friday"`, `"in 3 days"`) opens or creates the matching note in your configured daily folder.
- **Agent tools:** Cross-space `search`, `graph`, `diagnose`, `unlinked_mentions`, `link_mention`, `complete`, `embed`, and `daily` only — with `space` accepting `"self"` (strictly the caller's project + threads), `"session"` (current thread only), `"here"`, `"global"`, `"all"`, or any Place/project/bot name. Normal reading, editing, renaming, and deleting stay in Roam's native document tools.

## Performance

Vault keeps a stateful, ACL-aware index inside WASM linear memory and updates it incrementally as notes change. On a 2,000-note synthetic vault benchmarked against upstream Rust `markdown-oxide` v0.26.0 over LSP stdio:

| Operation (2,000 notes)                     |     `markdown-oxide` | Blood `oxide.wasm` |
| ------------------------------------------- | -------------------: | -----------------: |
| Binary size                                 | 7.95 MB (native ELF) |      529 KB (WASM) |
| Resolve target (goto-definition)            |             15.65 ms |               3 us |
| Complete `[[note#Heading` / `[[note#^block` |  23.09 ms / 22.92 ms |        7 us / 5 us |
| Complete `#tag`                             |             37.83 ms |              10 us |
| Complete `[[note-001`                       |             28.00 ms |             200 us |
| Build full graph (2,001 nodes, 6,202 edges) |                  n/a |            3.28 ms |
| Full-text search                            |                  n/a |            2.87 ms |

Full 500-note and 2,000-note tables, methodology, and caveats are in [docs/benchmarks.md](./docs/benchmarks.md).

## Settings

In **Vault** settings, choose which agent actions are enabled (`read`, `write`), the default write space (`Current place` or `Global`), and the daily notes folder (`daily` by default).

## Notes and limits

- Maximum size is 512 KB for notes saved through Vault.
- Access follows Roam's native permissions: people and agents only see workspaces and documents they can read, and can only edit notes when they have write permission on the underlying Roam Document.
- To rebuild `oxide.wasm` from the Blood sources under `oxide/`, install Blood and run `bun run test:oxide && bun run build:oxide`.
