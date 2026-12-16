---
"@howaboua/pi-codex-conversion": minor
---

- Compare execution modes in `/codex` → **General**. Each mode now shows its capabilities and ratings for tool speed, compute speed, RAM efficiency and resilience.
- Added **Psychoscript Code** for confined JavaScript and **Psychoscript Notebook** for TypeScript syntax without type checking. Both require Node.js 24+ or Bun 1.4+ and the optional `psychoscript` package. Both move large idle bindings to disk. The notebook also supports durable checkpoints and concurrent isolated cells.
- Reduced execution overhead in TS Notebook, VM Code and Code. Fixed a VM Code worker heap leak and a busy loop on promises that never settle.
- Eliminated command latency stalls when background shell sessions are running, and sped up high-volume `exec_command` pipe and TTY output processing.
- Sped up `view_image` on static PNG, JPEG and WebP files, `read_audio` on large files, and `apply_patch` on large file edits (fixing a 64 MiB output failure on very large files and large-diff rendering stalls).
- Reduced startup blocking on local checkouts, deferred bash parser WASM loading until needed, cut redundant per-turn context/config work, and memoized live trace, streaming code preview, auxiliary tool and background widget rendering.
