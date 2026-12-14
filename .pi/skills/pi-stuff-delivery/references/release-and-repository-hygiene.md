## When to add a changeset

- Add a changeset only for workspace changes that alter published behaviour or payload. Docs, tests, dependency-only bumps, ignored build output, and repo plumbing need none.
- Keep one changeset per changed extension, one extension per file. Use `.changeset` for the next release and `.changesets-pending` for deliberately deferred publication (see `.changesets-pending/README.md`).
- Never hand-author aggregate changesets (`pi-extensions`, `pi-skills`, `pi-stuff`). When deleting a bundled package, do not invent a changeset for it; `bun run changeset:aggregates` handles affected bundles from the base commit.
- Stage a new package tree first so changeset discovery sees it against `origin/main`. Drop notes for reverted changes and remove active changesets already consumed on `origin/main`, while preserving inherited pending notes.

## Writing changesets (user-facing release notes)

- Write final changelog copy for installed users against the last release, not a PR summary, commit log, or internal dev/agent note.
- Use separate, short bullet points for distinct outcomes. Never cram multiple changes into one long paragraph or add a generic "Changes" heading.
- Describe what users experience, see, or need to do: name the changed tool, command, setting, or symptom and its effect. State deltas directly ("Added", "Fixed", "Removed", or "X now does Y").
- Omit internal code, symbol names, options, and plumbing (such as internal flag names or registration details) unless an external integrator must migrate.
- Avoid permission prose ("let", "allow", "enable"), vague intent, temporary pre-release fixes, and review history unless they explain a user-visible limit or recovery path.
- A new package gets a concise initial-release bullet list of core capabilities, never pre-release bug-fix history.
- Put `**Breaking**:` and migration guidance first. Reserve **Breaking** for incompatible changes to a supported downstream integration, existing user settings, or persisted data. Prompt wording, tool discovery output, or cache hits are ordinary entries unless they break one of those contracts.
- Lead with the delivered capability and keep limitations proportionate.

## Validation & versioning commands

- During editing, run focused package checks. For a dev/main push, let the installed pre-push hook run the changeset and packed-extension checks once. For local validation without pushing, run `bun run changeset:check` and `bun run check:changed` after committing. Workspace discovery compares committed trees, not working edits.
- Before inspecting a release plan, run `bun run changeset:aggregates` and use `bun run version-packages` rather than raw Changesets versioning. Do not activate unrelated deferred packages merely to consolidate notes.
