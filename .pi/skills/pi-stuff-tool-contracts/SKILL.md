---
name: pi-stuff-tool-contracts
description: "Read when changing agent-facing tool contracts, prompts, skills, AGENTS.md or subagent guidance in this repository."
---

Discover and load applicable general tool-design, prompt-caching (when active tools or system-prompt metadata change), and writing (for telegraphic prose or copy) skills first. This skill adds only this repository's local conventions, measurement script, and validation boundaries.

Treat consequential agent-facing constraints as specifications. Use RFC 2119/8174 terms deliberately:

- MUST, REQUIRED, SHALL: obligation. MUST NOT, SHALL NOT: prohibition.
- SHOULD, RECOMMENDED and SHOULD NOT, NOT RECOMMENDED: strong recommendations with justified exceptions.
- MAY, OPTIONAL: permission or optionality, not uncertainty. State facts and possible outcomes in ordinary language.

Choose the actual strength, conditions and authority; do not mechanically capitalise every keyword. Remove a negative clause only when the remaining requirement entails it. Preserve recovery and exceptions. Capitalisation signals intent, not proven model compliance.

Local conventions:

- Start tool-specific standing guidance with `tool_name: concise guidance`, not "Use tool_name to..." framing.
- Telegraphic prose: repository `AGENTS.md` and all agent-facing tool descriptions, parameter descriptions, usage guidance and recovery prompts. Applies across Pi extensions, nested tools and MCP servers. Preserve syntax, conditions and authority boundaries. Never rewrite conversation or reply text.
- Exception: Pi Codex Conversion's own tool descriptions and guidance follow **Compact system prompt** (`prompt.heavySystemPromptOverwrite`). On → telegraphic. Off → plain prose. Independent of model scope and execution mode. Tools exposed through PCC by other extensions keep their own wording.
- Default to general-purpose assistance and scope coding assumptions to coding tasks. Use tools for agents and one routed slash command by default for users.
- Pi tool callbacks may need explicit native `Static` annotations.

## Measure text

Inspect retained VM Code or TS Notebook bindings before writing measurement tooling. Reuse `piStuffTokenCount` when available with existing package prompt and schema builders.

Use `scripts/tool-token-lines.mjs` as this repo's preliminary migration and copy-cost probe. If its dependency is absent, install it once:

```bash
(cd .pi/skills/pi-stuff-tool-contracts/scripts && bun install --frozen-lockfile --ignore-scripts)
node .pi/skills/pi-stuff-tool-contracts/scripts/tool-token-lines.mjs <extension-file-or-directory>
```

Add `--json` for machine-readable output. The helper rejects known obsolete TypeBox, Pi package-scope, and removed custom-tool API markers before reporting an o200k token proxy over detected source lines.

The proxy is not the emitted schema or prompt payload. It can miss dynamic strings, imported schemas, conditional modes, and provider serialization. Use it only to locate likely duplication.

## Validate the changed boundary

For wording-only edits, compare before-and-after prompt text and serialized schemas for affected modes using existing builders and token tooling. Review the diff for preserved instructions and constraints, and run focused checks. A small VM Code or TS Notebook cell is enough; do not build an SDK harness, launch comparison sessions, or add tests merely because the text is model-facing.

For changes to schema shape, registration, prompt assembly, routing, or provider serialization:

- Capture before-and-after emitted schemas and prompt additions for the affected modes and conditional tool sets, including final provider rewrites. Reuse existing capture tooling first.
- Inspect assembled output across extension boundaries. Source proxies and passing functional tests do not prove the emitted contract.
- VM Code, Code, and TS Notebook bindings sit outside provider JSON schemas. Check their final guidance separately from native schemas; a callable binding does not prove its contract survived.
- New probes need a concrete risk that existing checks cannot resolve. Missing captures limit the claims you can make; they do not automatically justify a new harness.
- Check affected model-visible results and run the owning package's relevant checks.

Measure schema and prompt text separately. Label source proxies as proxies, not emitted-payload or task-cost savings. Delete temporary captures and probes after validation.

For nested tool results, measure the saved JSONL row with many calls and minimal outer output. Per-trace limits multiply across a cell, and `wait` can save the same traces again. Check live `tool_result` consumers before reducing `details`, then reopen the session and verify failure visibility and media references. A working live renderer does not prove the saved result is usable.
