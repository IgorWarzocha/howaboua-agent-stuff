---
"@howaboua/pi-codex-conversion": minor
---

- Compare execution modes in `/codex` → **General**. Each mode now shows its capabilities and ratings for tool speed, compute speed, RAM efficiency and resilience.
- Added **Psychoscript Code** for confined JavaScript and **Psychoscript Notebook** for TypeScript syntax without type checking. Both require Node.js 24+ or Bun 1.4+ and the optional `psychoscript` package. Both move large idle bindings to disk. The notebook also supports durable checkpoints and concurrent isolated cells.
- Reduced execution overhead in TS Notebook, VM Code and Code. Fixed a VM Code worker heap leak and a busy loop on promises that never settle.
- Foreground commands no longer queue behind idle background sessions. Large pipe and terminal outputs are processed faster, and results now flag gaps when a burst exceeds the native buffer.
- **Compact system prompt** now shortens running-shell notices. Multiple background sessions started in one cell share a single notice.
- Sped up large audio reads and large patch previews. Editing a large file no longer fails because `apply_patch` sends both file versions through a 64 MiB output buffer.
- Local checkouts no longer wait for the npm version check at startup. The Bash parser loads on the first active turn. Long sessions spend less time rebuilding context and redrawing tool traces, previews and background shell status.
