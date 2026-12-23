# Move an old notebook to PCC Notebook

Pi Codex Conversion 6 replaced TS Notebook, Psychoscript Notebook and named notebooks with one project file, `.pi/notebook.ts`. Old notebooks stay on disk. Nothing loads or deletes them.

## Convert

Open the project in Pi and run `/notebook convert`. It puts a prompt in the editor that tells the agent where the old notebook is, how to read it and what works in the new one. Name the helpers you want back, then send it.

Imports, npm packages, Node APIs, fetch and timers don't work in cells. The agent rewrites those helpers to use tools, or keeps them as script files in the project and calls them.

## Where old notebooks are

Under Pi's agent directory (`~/.pi/agent` on Linux and macOS, `%USERPROFILE%\.pi\agent` on Windows, or `PI_CODING_AGENT_DIR`):

| Notebook | Folder |
| --- | --- |
| TS Notebook, with profiles | `ts-state` |
| Psychoscript Notebook | `psychoscript-notebook` |
| Named notebooks | `named-notebooks` |
| Deno Notebook | `cache/pi-codex-conversion/notebook-mode` |

Pi sessions also keep the source of every cell.

**Deno Notebook:** `/notebook convert` doesn't look for it. Add its folder to the prompt before you send it. `journals`, `sessions`, `projects` and `profiles` inside it hold different parts of the state.

## Clean up

This permanently removes old notebook work. Paste it once you have what you need:

```text
Delete Pi Codex's old notebooks on this machine. I no longer need them.

Use the active Pi agent directory: ~/.pi/agent on Linux or macOS, %USERPROFILE%\.pi\agent on Windows, or PI_CODING_AGENT_DIR if set. First check that no Pi session is still running a version of Pi Codex Conversion before 6. If one is, stop and tell me which.

Remove only ts-state, psychoscript-notebook, named-notebooks, cache/pi-codex-conversion/notebook-mode, cache/pi-codex-conversion/js-notebook, cache/pi-codex-conversion/runtimes and cache/pi-codex-conversion/code-mode under that directory.

Keep all Pi sessions and settings, and every project's .pi/notebook.ts and .pi/notebook.json. Tell me what is gone and what you skipped.
```
