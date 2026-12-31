# Oxide Engine Benchmarks

Vault ships its own Markdown Oxide engine written in Blood (`oxide/`) and compiled to a single cross-platform WebAssembly module (`oxide/oxide.wasm`). Notes stay indexed in WASM linear memory with pre-parsed headings, block anchors, links, and per-caller space ACL checks, so interactive operations run in process without spawning an LSP server.

## Test setup

- **Baseline:** upstream Rust [`markdown-oxide`](https://github.com/Feel-ix-343/markdown-oxide) v0.26.0 built with `cargo build --release` (`7.95 MB` native Linux ELF), driven over stdio JSON-RPC LSP with a warm workspace index.
- **Candidate:** Roam Vault's Blood-compiled `oxide.wasm` (`529 KB` after removing unused stateless ops and rename helpers; `651 KB` at benchmark time, `--opt 3`, zero WASM imports) driven through `OxideVaultIndex` (`oxide/bridge.ts`) with reusable scratch memory buffers and numeric op dispatch.
- **Workload:** synthetic Obsidian-style vaults of 500 and 2,000 Markdown notes across 8 folders and 4 spaces, each containing YAML frontmatter, tags, aliases, headings, `^block-id` anchors, wikilinks, heading links, fenced code blocks, and periodic unresolved links.
- **Measurements:** median and p95 wall-clock latency in the same Linux environment after warmup iterations.

## 500-note vault

| Operation | `markdown-oxide` (Rust LSP) | Blood `oxide.wasm` | Speedup |
| --- | ---: | ---: | ---: |
| Cold start and full index | 26.33 ms | 26.25 ms | 1.0x |
| Incremental save (1 note upsert) | n/a | 24 us (p95 41 us) | n/a |
| Complete `[[note-001` | 7.17 ms (p95 8.19 ms) | 66 us (p95 86 us) | 109x |
| Complete `[[note#Heading` | 5.54 ms (p95 6.40 ms) | 5 us (p95 8 us) | 1,039x |
| Complete `[[note#^block` | 5.29 ms (p95 6.35 ms) | 4 us (p95 7 us) | 1,325x |
| Complete `#tag` | 8.79 ms (p95 11.30 ms) | 11 us (p95 16 us) | 833x |
| Resolve target (goto-definition) | 3.58 ms (p95 4.00 ms) | 2 us (p95 9 us) | 1,463x |
| Diagnostics (single note) | 310.48 ms* (p95 311.10 ms) | 77 us (p95 161 us) | 4,058x |
| Diagnostics (all 500 notes) | n/a | 628 us (p95 642 us) | n/a |
| Rename links across vault | 3.56 ms (p95 4.00 ms) | 79 us (p95 85 us) | 45x |
| Build full graph (501 nodes, 1,552 edges) | n/a | 720 us (p95 784 us) | n/a |
| Full-text search | n/a | 662 us (p95 681 us) | n/a |
| Unlinked mentions scan | n/a | 391 us (p95 427 us) | n/a |
| Extract `![[embed#Heading]]` | n/a | 14 us (p95 32 us) | n/a |
| Resolve natural daily date | n/a | 3 us (p95 6 us) | n/a |

## 2,000-note vault

| Operation | `markdown-oxide` (Rust LSP) | Blood `oxide.wasm` | Speedup |
| --- | ---: | ---: | ---: |
| Cold start and full index | 80.81 ms | 77.94 ms | 1.0x |
| Incremental save (1 note upsert) | n/a | 19 us (p95 30 us) | n/a |
| Complete `[[note-001` | 28.00 ms (p95 32.90 ms) | 200 us (p95 225 us) | 140x |
| Complete `[[note#Heading` | 23.09 ms (p95 25.42 ms) | 7 us (p95 12 us) | 3,189x |
| Complete `[[note#^block` | 22.92 ms (p95 26.07 ms) | 5 us (p95 10 us) | 4,207x |
| Complete `#tag` | 37.83 ms (p95 42.40 ms) | 10 us (p95 13 us) | 3,918x |
| Resolve target (goto-definition) | 15.65 ms (p95 18.47 ms) | 3 us (p95 13 us) | 5,141x |
| Diagnostics (single note) | 327.68 ms* (p95 329.92 ms) | 346 us (p95 373 us) | 947x |
| Diagnostics (all 2,000 notes) | n/a | 2.90 ms (p95 3.85 ms) | n/a |
| Rename links across vault | 18.49 ms (p95 20.66 ms) | 366 us (p95 400 us) | 51x |
| Build full graph (2,001 nodes, 6,202 edges) | n/a | 3.28 ms (p95 4.20 ms) | n/a |
| Full-text search | n/a | 2.87 ms (p95 2.93 ms) | n/a |
| Unlinked mentions scan | n/a | 2.13 ms (p95 2.18 ms) | n/a |
| Extract `![[embed#Heading]]` | n/a | 15 us (p95 40 us) | n/a |
| Resolve natural daily date | n/a | 3 us (p95 7 us) | n/a |

## Caveats

- *`markdown-oxide` debounces `textDocument/publishDiagnostics` by roughly 300 ms after a `didChange` event. Subtracting that debounce puts its single-note diagnostic compute near 10 ms at 500 notes and 28 ms at 2,000 notes, compared with 77 us and 346 us in Blood WASM.
- `markdown-oxide` runs as a separate child process over stdio JSON-RPC, which adds IPC overhead that an in-process WASM module avoids. That architectural difference is part of why Vault embeds its own WASM engine instead of bundling a platform-specific binary.
- `markdown-oxide` reads Markdown files directly from disk on cold start, while Vault loads notes from Roam's SQLite tables and keeps a revision-keyed snapshot synced incrementally with the WASM index.
