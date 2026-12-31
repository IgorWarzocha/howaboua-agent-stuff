---
name: pi-stuff-changesets
description: "Read before writing, editing or reviewing a changeset, changelog entry or release note."
---

Write for someone coming straight from the last release. Check what shipped against `origin/main`, including defaults, commands and public APIs. Describe the difference they’ll notice. Leave out our false starts.

## Choose a section

Use these labels once each, in this order. Omit empty sections.

- **BREAKING**: A supported setup or workflow no longer works, someone must migrate, meaningful data or access is lost, or a downstream integration must change. Say what stopped working, who is affected and how to recover, if possible.
- **FEATURES**: Something people can do now that they couldn’t before.
- **CHANGES**: Something they already use behaves differently. This includes defaults, automatic actions, moved controls and replacements that preserve the workflow.
- **FIXES**: Something that went wrong and no longer does.

Before writing BREAKING, finish this sentence: “In the last release you could ___; after updating you can’t unless you ___.” If there’s no way back, say what’s lost. Check the old behaviour was supported. Don’t invent a hypothetical script to justify the label.

A replacement that does the same job differently is a change. “Daybreak is now a toggle instead of separate Blue and Red models.” A tool an agent used internally is not automatically a public API.

Trust the reader. Say where GitHub Watch posts updates and how to change it. Don’t explain that tagging a bot can start a turn or that generating a picture uses an image generation. Use the names people see. Thank contributors by login. Give each outcome one short bullet in one section.

## Example

```md
---
"@howaboua/pi-roam-agent-comms": patch
---

**FEATURES**

- The Swarm overview tracks progress from finished Board threads instead of asking agents to record it by hand.

**CHANGES**

- Swarm and Notes refresh automatically. The refresh buttons are gone.

**FIXES**

- You can start another swarm from the same pane after stopping one.
```

## Files

- One note per package, named after it: `.changeset/pi-ask.md`, `.changeset/pi-roam-ask.md`. Add to an existing note.
- For a new package, start with `**First release.**` and one sentence describing it. Follow with a few bullets without section labels.
- `bun changeset -- --breaking|--feature|--change|--fix "..."` creates patch notes. The label does not choose the bump. Major only on explicit instruction. Flag any BREAKING notes in patch or minor releases.
- Run `bun run changeset:check` after committing. Bundle notes are generated, never written by hand.

Timing, deferred notes and version commands: `../pi-stuff-delivery/references/release-and-repository-hygiene.md`.
