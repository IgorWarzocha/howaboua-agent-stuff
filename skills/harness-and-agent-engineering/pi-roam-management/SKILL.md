---
name: pi-roam-management
description: "Read before explaining, configuring or troubleshooting Pi Roam settings, plugins, workspaces, agent tools or prompt sources."
last-changed: "2026-12-22"
---

Read `pi:pi-roam` first. In Roam with PCC, use `text(await tools.docs({action:"read",doc:"pi:pi-roam"}))`. Then read the owning plugin’s installed docs. `pi:plugins` is a platform guide; `pi.control` describes the plugin manager. Use `docs.list` to find other IDs. Outside Roam, use the target installation’s docs and `pi-roam --help`. A checkout is not evidence of what the server has loaded.

## Find the setting that owns the behaviour

- **Whole Pi:** `control_plugins.list` or `pi-roam plugin list` shows installed plugins, not what a particular agent can call. Check switch, loaded state and dependencies before changing a plugin. A plugin can provide UI, indexing or machine services without exposing tools. Turning it off affects people and other sessions too.
- **Place:** Start at the affected session and trace its project and ancestors up to Global. A workspace is a place. A Thing is an item in a place, such as a document or configuration. `things.workspaces` locates places, `things.things` lists their contents and `things.open` shows an item to the person. Use the item’s own tools to read or edit it. Check inheritance, local overrides, Disable here and the agent’s role. A person’s access need not match the agent’s.
- **Session:** `coding_project_make` creates a project tied to a machine and folder. `sessions_defaults` sets how new sessions start. `sessions_session` manages individual sessions. A subagent runs inside a session; Agent to agent reaches a different session. Read `pi.coding` or `pi.sessions` for the specific operation.
- **Agent tools:** Read `pi.harness`. A management tool changes settings, not necessarily the underlying capability. For example, `harness_places` controls access to `things`. Removing Code Mode management is different from switching off native Code Mode, which can strand tools behind it. `mcp_server` and `mcp_files` manage connections and discovery. Check connected tools separately.

## Resolve a missing or unexpected tool

In PCC, call known signatures directly. For an unlisted capability, use `text(api())` for names, then `text(api(group))` or `text(api(group, action))`. Search `ALL_TOOLS` by name instead of printing every signature. These are PCC aliases, not stable plugin IDs. Without PCC, use the registered names and discovery mechanism in the current session.

Direct includes the signature in the prompt. Deferred advertises a name. Hidden omits the advertisement but keeps discovery and calls. Disabled removes the tool from PCC cells. None of these settings turns a plugin off. Check the active model, execution mode, permissions and individual actions before attributing a missing group to a plugin switch. For a permission change, verify the actual access boundary, not just the prompt.

## Trace what reaches the prompt

Read `pi.prompt`. Inspect the active session’s machine and working folder, not just the server.

- Instructions accumulate from Global down. `prompt_instructions` edits those persistent texts, not the whole system prompt. `prompt_agents_files` controls which files are read. Check both global switches and the working folder’s ancestors. Roam looks in `~/.config/pi` for global AGENTS.md, not the terminal agent’s `~/.pi/agent`. Check the file paths shown in Settings before copying anything.
- `prompt_templates` controls composer slash templates. `prompt_skills` controls native skill discovery and mentions. With Howaboua Skills active, the native prompt list can be suppressed while mentions still work. Its own skill roots are independent. Check what the agent can list and what the person can mention separately.
- With Comms, distinguish **Context tools** from **Session search**. Comms can provide history and rollover without the former. Ranked history uses the latter’s index, which also powers cross-session message search for people.

## Check the result

For a plugin change, compare the live list and `control_plugins.errors` with the previous state. For a settings change, read back the effective value at the intended place and check the affected surface: prompt, callable action or human UI. A successful Apply alone proves none of those. If applying would replace the worker running this conversation, preserve a checkpoint first. Don’t repeat a cancelled switch or Apply until you’ve checked whether it took effect.
