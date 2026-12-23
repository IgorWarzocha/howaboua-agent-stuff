---
name: pi-stuff-changesets
description: "Read before writing, editing or reviewing a changeset, changelog entry or release note."
---

A changeset is a message to someone who just updated and wonders what happened to their setup. They don't know the code, the pull request or what you tried first.

Every bullet goes under one of three labels, in this order. Leave out a label with nothing under it.

```md
---
"@howaboua/pi-codex-conversion": major
---

**BREAKING**

- TS Notebook mode is gone. You're moved to Psychoscript cells, with PCC Notebook on.

**FEATURES**

- `/pcc recommended` shows what differs from the recommended settings and applies it if you agree.

**FIXES**

- Pressing Esc during a tool call no longer throws away your variables.
```

## BREAKING is about people, not code

Ask: **someone updates and touches nothing. Is anything different from how they left it?** Then it's BREAKING, also when the code is perfectly compatible, the change is an improvement, or a migration handles it.

- A setting, mode, command, shortcut, tool or file they used is gone, renamed or moved
- A setting they chose is ignored, reset or converted into something else
- **A default flips for people who never set it.** Something is now on, off, bigger or on another model
- Something now happens by itself: it spends quota or credits, sends data somewhere, starts a turn, deletes or redeems
- Saved notebooks, notes, sessions, profiles or prompts aren't loaded, or behave differently
- Something they do by habit stops working, such as saying goodbye to end a call
- It leaves a bundle they installed (CI writes that one)
- An extension or saved script that uses our API has to change

Not BREAKING: renamed internals, new wire formats, a refactor, a protocol bump, stricter types, or a changed prompt, as long as nobody's setup changes. A bug that people relied on is.

Write it as **what's gone or different → what happens to you → what you can do**:

- Good: "TS Notebook mode is gone. You're moved to Psychoscript cells, with PCC Notebook on. Run `/notebook convert` to move your old scripts."
- Good: "Suggestions are now on if you never set them, and count towards your model usage. Turn them off in `/suggestions`."
- Bad: "Removed `executionMode` from the config schema."
- Bad: "Suggestions are on by default." The reader can't tell that it changed for them.

Name the old thing the way they saw it in the settings. If they're migrated, say to what. If they can go back, say where. If they can't, say so.

To find them, compare with the last release, not with your last commit: `git diff origin/main -- <package>` for defaults, settings contracts, commands and shortcuts, and the released README. Don't guess what the old default was.

**The label doesn't pick the version.** Major only when Igor says so. If there's a BREAKING bullet in a patch or minor, tell them when you hand over.

## FEATURES and FIXES

- **FEATURES**: something they can do, see or choose now. Start with the thing itself, not "Added support for".
- **FIXES**: something that went wrong and doesn't any more. Say what they saw, not what caused it.
- A new default for new installs only is a FEATURE. Say that existing settings stay.

## Every bullet

- One outcome, one or two short sentences, in plain words. Use the names from the screen: command, setting, key.
- No symbols, internal modes, refactors, test notes or "improved robustness". Can't say what someone notices? Leave it out.
- No changes that were made and undone before the release.
- Thank people by login when a fix or idea was theirs.
- Library packages, such as `pi-codex-wire`, may name exports. Their readers are developers.

## Files

- One per package, named after it: `.changeset/pi-ask.md`, `.changeset/pi-roam-ask.md`. Add to the one that's there.
- A new package starts with `**First release.**`, one sentence on what it is and a few bullets, without labels.
- `bun changeset -- --breaking|--feature|--fix "..."` makes one with a patch bump. Edit the file for more.
- `bun run changeset:check` refuses bullets without a label. The push hook runs it.
- Bundle notes are generated, with everyone's BREAKING first. Never write them by hand.

Timing, deferred notes and version commands: `../pi-stuff-delivery/references/release-and-repository-hygiene.md`.
