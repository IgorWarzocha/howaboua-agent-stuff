---
"@howaboua/pi-codex-conversion": minor
---

- **Breaking:** Use `/pcc` instead of `/codex`. Existing subcommands are unchanged.
- Added **Psychoscript Code** for confined JavaScript and **Psychoscript Notebook** for TypeScript syntax without type checking. Both require Node.js 24+ or Bun 1.4+ and the optional `psychoscript` package. VM Code remains the default.
- Compare execution modes in `/pcc` → **General**. An unsupported saved mode stays selected but inactive until you upgrade or choose another mode.
- Both Psychoscript modes move large idle bindings to disk. The notebook adds checkpoints and concurrent isolated cells. Resetting it leaves shared data on disk for other sessions.
- If a Psychoscript checkpoint fails to load, execution stops without overwriting it. Reset the notebook or load a working profile or recovery candidate to resume.
- TS Notebook now captures changes between cells and retries failed checkpoint writes. VM Code no longer leaks worker memory or spins on promises that never settle.
- Foreground commands no longer wait behind idle background sessions. Shell input arrives in order, cancellation works during startup and results flag dropped output.
- With **Compact system prompt** enabled, background shells started in one cell share one short notice.
- Large audio files and patch previews load faster. Large edits no longer fail when the combined file versions exceed the `apply_patch` output buffer.
- Local checkouts skip the startup npm check. Long sessions spend less time redrawing tool traces and shell status. Expanding an old patch shows the original preview.
