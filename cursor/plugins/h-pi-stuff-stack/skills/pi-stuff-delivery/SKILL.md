---
name: pi-stuff-delivery
description: "Read before splitting modules, changing branches, committing work, writing changesets, or opening, updating or landing a pull request."
---

Work on `dev`, in place. Use a worktree and task branch only when concurrent work needs isolation. Other branches require explicit authorisation. Commit when asked, push when asked. For a pull request from somebody else, read `pi-stuff-outside-prs`.

Discover and load an applicable general repository delivery skill before committing or publishing.

## One pull request

`dev` → `main` carries everything since the last release, one commit per independent change. Include the whole current checkout. Say so before pushing if something has to stay out.

- `bun run check:push` is the gate. The push hook runs it on a clean checkout. Let it run once. GitHub doesn’t check pull requests.
- Native sources changed: push with `NATIVE_BUILD_PENDING=codex`, `grok` or `codex,grok`, wait for the binaries commit, pull it and run `bun run check:all`.
- New npm package: `roam/RELEASING.md`. Its first publish is by hand, before the merge.

Put substantial review evidence in a PR artifact through the repository-delivery workflow. Group comparisons by feature, with baseline, workload and results. Keep routine gate outcomes in the PR body.

## Issues

Compare the final diff with the open issues, and read the reporters' latest replies. `Closes #N` for resolved work and `Refs #N` with what's left for partial work, in the body of the pull request that targets `main`. GitHub ignores `Closes` on pull requests into `dev`, so carry those over. Read the body back with `gh pr view --json body,closingIssuesReferences`, then check the issues closed after the merge.

Don't hold back closing until npm publication unless asked. Changesets' own version pull requests don't inherit issue references.

## Release

When Igor explicitly asks to drive a release through admin overrides, use the GitHub account they authorise, verify its identity, and merge the reviewed head with `--admin --match-head-commit`. Do not manufacture an approving review or disable repository rules. Follow the Changesets version PR through merge and npm publication rather than stopping at the feature PR. Fix failing checks and material findings before merging.

After it: verify npm, then align `dev` with `main`. Never merge `main` into `dev`.

## Changesets

Read `pi-stuff-changesets` before writing one, and `references/release-and-repository-hygiene.md` for timing and commands. Before a release, compare defaults and settings with `origin/main` once more and check that every change to somebody’s setup is under BREAKING.

## Module splits

After a behaviour-preserving split, run `bun refactor:compare --base <pre-refactor> --entry <old path> --probe <ESM>`. Give old and new modules identical inputs, assert normalised outputs, and explain every reachable old-side path. Traversal coverage is not proof. Retain probes only for durable independent contracts.

Topic pull requests under one collector only when a split was asked for: `pi-stuff-release-umbrella`.
