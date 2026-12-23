- Codex prompts and tools in Pi. Provider transport and native compaction → `../codex-provider`. Both stand alone. Optional collaboration over Pi events only; no provider imports.
- Nested adapters preserve declared `structuredContent` after protected-output checks. Protected results: opaque receipts, never JS data.
- One prompt style, telegraphic, for every model in scope. Replaces Pi’s stock scaffold. A user’s own system prompt stays, with ours appended. Preserve other extensions’ wording. Keep behaviour separate from runtime mechanics.
- `DEFAULT_CODEX_CONVERSION_CONFIG` is the recommended preset. `/pcc recommended` goes back to it. Nothing that costs quota, needs an account or is taste.
- README: foldable, for people, no APIs or developer setup. Contracts: `../../../docs/extension-apis.md`.
- Name the engine in the status line from `EXECUTION_MODE_LABELS`. It isn’t a setting.
- Run bundled helpers directly. Rebuild checkout, don't patch npm install. Web/image: TS packages. `tools.customRustBinariesDir`: filename-based helper override. Incompatibility errors point there, no loader noise.
- Native builds: `github_watch` with Actions run URL. If unavailable or unsupported → `gh run watch <id> --exit-status` near 10–15 min. No polling loops, background shells or temp logs.
- Instructions → `src/developer-messages.ts`. `trySendCodexDeveloperCustomMessage` preserves rendering; false = unsent → `pi.sendMessage`. Delivery errors throw.
- Preserve chronological developer carriers and UI/history identity. Provider owns Responses projection when present. Toolkit-only Responses use the shared text carrier. No system-prompt updates.
- TS topology changes → root `bun run knip`.

## Upstream routes

Before upstream-derived edits: pin vs `~/Frameworks/codex` HEAD + path history. Reference only, no automatic upgrade. Keep Pi adaptations; provenance for adopted code only. Paths relative to `~/Frameworks/codex/codex-rs/`:

- `apply-patch/src/`, `utils/absolute-path/src/`, `utils/path-uri/src/`: one pin, `src/tools/rust/UPSTREAM.apply-patch`. Product changes in sync-preserved `standalone_executable.rs` and `pi-apply-patch-fs`. Keep API adaptations in `src/tools/rust/VENDORED.md`.
- `utils/image/src/` and `utils/cache/src/`: shared pin `src/tools/rust/crates/codex-utils-image/UPSTREAM`. `src/tools/view-image/rust/main.rs`: Pi wrapper.
- `utils/pty/src/`: `src/tools/rust/crates/codex-utils-pty/UPSTREAM`. Shell adapts `exec-server/src/local_process.rs`, pin `src/tools/exec/rust/UPSTREAM`; not a copied server.
- `vendor/tree-sitter-bash/`: WASM from the npm tarball pinned in `UPSTREAM`. No native install hook.
