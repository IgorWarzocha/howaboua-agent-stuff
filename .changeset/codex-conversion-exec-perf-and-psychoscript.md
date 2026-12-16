---
"@howaboua/pi-codex-conversion": minor
---

- Compare execution modes in `/codex` → **General**. Each mode now shows its capabilities and ratings for tool speed, compute speed, RAM efficiency and resilience.
- Added **Psychoscript Code** for confined JavaScript and **Psychoscript Notebook** for TypeScript syntax without type checking. Both require Node.js 24+ or Bun 1.4+ and the optional `psychoscript` package. Both move large idle bindings to disk. The notebook also supports durable checkpoints and concurrent isolated cells.
- Reduced execution overhead in TS Notebook, VM Code and Code. Fixed a VM Code worker heap leak and a busy loop on promises that never settle.
