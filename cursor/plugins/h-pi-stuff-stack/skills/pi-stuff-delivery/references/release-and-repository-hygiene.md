## When to add a changeset

- Add a changeset only for workspace changes that alter published behaviour or payload. Docs, tests, dependency-only bumps, ignored build output, and repo plumbing need none.
- One changeset per changed package, one package per file, named after the package: `.changeset/pi-ask.md`, `.changeset/pi-roam-ask.md`. Add to the file that is there. A pair that changed on both hosts gets both. Use `.changeset` for the next release and `.changesets-pending` for deliberately deferred publication (see `.changesets-pending/README.md`).
- Never hand-author aggregate changesets (`pi-extensions`, `pi-skills`, `pi-stuff`). When deleting a bundled package, do not invent a changeset for it; `bun run changeset:aggregates` handles affected bundles from the base commit.
- Stage a new package tree first so changeset discovery sees it. Commands compare with `origin/main` on `dev` and with `origin/dev` on any other branch (`scripts/changed-base.mjs`). Drop notes for reverted changes and remove active changesets already consumed on `origin/main`, while preserving inherited pending notes.

## Writing changesets

Read `pi-stuff-changesets`. Order sections BREAKING, FEATURES, CHANGES, FIXES. Reserve BREAKING for supported workflows that stop working, required migrations, meaningful data or access loss, or downstream code that must change.

## Validation & versioning commands

- During editing, run focused package checks. Let the pre-push hook run the full gate once. Without a push, run `bun run changeset:check` and `bun run check:all` after committing. The changeset check compares committed trees. GitHub runs the full gate before publishing, not on pull requests.
- Before inspecting a release plan, run `bun run changeset:aggregates` and use `bun run version-packages` rather than raw Changesets versioning. Do not activate unrelated deferred packages merely to consolidate notes.
