---
name: pi-roam-management
description: "Read before explaining, configuring or troubleshooting Pi Roam settings, plugins, workspaces, agent tools or prompt sources."
last-changed: "2026-12-30"
---

Start where the problem happens. Identify the affected chat, person or agent, machine and working folder. If someone asks how Roam works, answer from the installed version. Don’t change settings to investigate a question.

Read the installed overview (`pi:pi-roam`) and the relevant section of the owning plugin’s docs. In Roam, use the docs tool to list titles and read by ID. Outside Roam, use the target installation’s docs and `pi-roam --help`. A source checkout can tell you what was built, not what’s running.

## Find what controls it

- **One chat behaves differently.** In Settings, start at that chat and work up through its project to Global. List the things in effect at the chat. Check where each lives, whether it’s inherited, overridden or disabled here, and who can change it. Editing the original affects other places too. For a local exception, use the narrowest override that works. See `pi.things`.
- **A person can do it but an agent can’t.** Check both roles in Share, including any role on the item itself. Use existing access first. For a one-off change, ask for temporary access at the place that owns the setting. Its Admins receive the request, not necessarily the person in the chat. For ongoing work, a person can give the session’s agents a standing role through Share. Explain the scope first: granting agents a role outside their session makes that session private. Don’t ask for Global Admin to edit one item.
- **New chats behave differently from existing ones.** Compare the project’s machine and folder, defaults for new chats and the affected chat’s own settings. A subagent works inside its parent session. Another session can have different tools and permissions. See `pi.sessions` and `pi.coding`.
- **A tool is missing.** Check the affected agent’s live tool catalogue and the specific action. Use the discovery help in that session rather than guessing a name from another chat. If PCC is installed, Direct includes the signature, Deferred advertises the name, Hidden leaves the tool discoverable and callable, and Disabled removes it from cells. None of those switches unloads a plugin. Check permissions, model and tool settings before changing a plugin. For MCP, check the connection and the tools it actually offers. Seeing the settings tool proves neither. See `pi.harness`.
- **A plugin appears broken.** Check the running plugin list, loaded state, dependencies and reported problems. A plugin may provide a screen or background service without any agent tools. Use `pi.control` for the installed controls. A plugin switch affects the whole Pi, not just this chat.

## Trace instructions and skills separately

**Unexpected or repeated instructions:** read `pi.prompt`. Written instructions accumulate from Global down. File instructions have three independent sources: the Pi server’s home folder, the session machine’s home folder and the working folder with its parents. Check the enabled sources and the paths actually shown in the affected prompt before copying files. Roam’s home file is `~/.config/pi/AGENTS.md`, not terminal Pi’s. If the server already supplies a shared rule, adding it to every client can repeat it.

**Missing or stale skill:** check what the agent can list and read by plain name, then check what the person sees on the Skills page or can mention with @. With Better Skills (`howaboua.skills`), the nearest same-named Roam skill wins and a Roam copy takes precedence over the file. Copies don’t sync. Check the winning text, references and any required assets before editing. For a regression, compare Versions. For a missing file skill, check Home folder and Project skills on the affected machine. To edit a skill, follow the authoring guidance available there.

**Missing history:** distinguish what the agent can see in its current context, what it can retrieve from earlier turns and what people can find through search. If Comms is installed, check Context tools and Session search separately. History and rollover can work without Context tools. Ranked history uses the Session search index.

## Make and verify a change

Record the current value and affected scope. Choose the smallest reversible change. Before applying plugins or restarting, check who else will be interrupted, confirm authority and save a checkpoint if the worker may be replaced. Apply reloads changed plugins across sessions. Restart replaces the server. Check what the installed controls require before choosing either. If a call is cancelled or disconnects, read the live state before retrying.

Verify from the affected chat or machine. Read back the effective setting, then test the original problem: open the screen, read the skill, try a harmless action or inspect a fresh prompt. For access changes, check that unrelated access stayed unchanged. Say what changed, who it affects and what you couldn’t verify.
