Toolkit friction: propose fix; tiny low-risk→owning source, never installed tooling. Report validation. Release/install caveats only requested/actionable.

Oxfmt, not Biome. Finish related edits before formatting. Use `--check` first. Only rewrite touched files that fail, then reread before patching again.

Latest released Pi only. Update root SDK pins → `bun run pi:sdk:sync` → refresh lockfile. No older-Pi fallbacks, patches or forks. Standalone extensions, optional runtime integrations. Write UI, examples and agent instructions for a standalone install. Offer optional actions only when available. Don’t assume a coding project or advertise sibling extensions. READMEs: for people. What it does, install, use, settings, gotchas. Plain and short. Tool arguments, protocols and internals → `docs/` or the API guide. Released `@earendil-works/pi-schema` builders/validators, not TypeBox. No personal names/paths, host assumptions, private workflows.

Before changing code→`codebase-hygiene`. Agent-facing tools, prompts, skills→`pi-stuff-tool-contracts`. Commits, PRs, releases→`pi-stuff-delivery`. All in `.pi/skills/`, linked from `.agents/skills` and `.claude/skills`.

Use the real names of settings, modes, actions and data in identifiers. Name shared code for the capability it actually serves. When you encounter a misleading name in scope, rename it and its callers so readers can follow the code. Keep public and persisted names stable unless deliberately changing their contracts.

Package fragment→root workspace globs→refs. Pi extensions: `pi/extensions/*`. Aggregates: `pi/bundles/*`. Shared skill packages: `skills/*`. Standalone MCP products and their companions: `mcp/`, grouped by product when they span packages. Substantial merge: check dependency currency. Exact direct npm/Cargo registry pins; ranged npm peers.

Sandbox/live TUI ONLY on explicit request→`sandbox-reviewer`, consecutive real Pi turns via Herdr. Probes need no sandbox and aren't TUI review. Release acceptance: candidate bundled native helpers, no overrides.

Display times: minutes; keep stored/required precision. Permanent tests: delete unless consequential gap beyond static checks/probes; add ONLY on request. Fragile ownership/order→nearest AGENTS.md; runtime checks→owner.

Defects need supported exposure, not synthetic repro/interleaving alone. Consequence vs complexity. Optional ≠ defect. Cull before recovery/compat.

`dev` in place. Prior dev PR merged→verify publication→align dev with main, never merge main in. Preserve dirty/unpublished work. One source PR unless explicit split/deferral. Provisional edits local; batch validated pushes. Human/bot comments pre/post push→fix concrete in-scope findings. Push ≠ merge.

Opening or updating the PR: include the whole current `dev` checkout, including earlier local work and new files. Separate independent changes by commit, not by PR. Validate and push the complete set. If anything blocks inclusion, surface it before pushing.

Before calling a PR ready, compare the full base-to-head diff with open issues, including outstanding references from earlier PRs. Read the latest reporter replies on candidates. Don’t use the existing PR body as the issue list. Put `Closes #N` for resolved work and `Refs #N` with the remaining gap for partial work in the PR body. Verify with `gh pr view --json body,closingIssuesReferences` and report both lists, even when empty.

`bun install` sets up the push hook. Push a clean checkout. The hook runs `scripts/check-push.sh` (`bun run check:push`): changesets, bundled binaries, every workspace, every packed extension. Let the hook run once. No CI on pull requests: `check-pull-request.yml` runs the same script for one PR, by hand only. Only for a required remote rebuild, use `NATIVE_BUILD_PENDING=codex`, `grok` or `codex,grok` on the source push. Pull the generated commit and run `bun run check:all` before merging.

Outside PRs target `dev` and follow `CONTRIBUTING.md`. Before touching one, read `.pi/skills/pi-stuff-outside-prs/SKILL.md`. Never check out, install or run a fork's code before reading its diff.

Use `.worktrees/<task>` for worktrees, never temporary storage.

After every push, the PR owner checks open review threads against the remote head and resolves verified fixes without waiting for a reminder. Explain decisions in the thread, link duplicates to the original, and leave incomplete work open. Read back the unresolved list.

One conversation owns follow-up. On PR creation or push, only the owner starts or confirms `github_watch` for the PR and separately for relevant Actions runs. Other agents report back without subscribing. After merge, watch Release when triggered. Read failures with `gh` and act on them. Don't poll. When done or after confirming handoff, cancel each remaining watch by URL.

Amend latest unpublished commit ONLY tiny immediate behaviour-preserving fix; behaviour/approach changes or later fixes→new commit.

`main` merge→Changesets→npm. Major ONLY on Igor's explicit instruction, including breaks/release. One changeset per package with published behaviour/payload delta, named after it (`.changeset/pi-ask.md`). BREAKING, FEATURES, CHANGES, FIXES. Reserve BREAKING for supported workflows that stop working, required migrations, meaningful data or access loss, or downstream code that must change. Read `.pi/skills/pi-stuff-changesets/SKILL.md` before writing one. Explicit deferral→`.changesets-pending`. None for ordinary docs/tests/dependency-only. CI owns aggregates.

## Agent Bridge

The running service loads this checkout at startup. Unless explicitly asked to keep changes local, finish runtime fixes by deploying and verifying them. From `apps/agent-bridge`, follow `RESTART.md`: use `npm run restart:worker -- <worker>` for the affected worker only. Restart the whole service only for supervisor or shared changes. Never bypass a failed preflight.

For Herdr, edit `mcp/herdr`, run `bun run herdr:sync` at the root and test before restarting the bundled `herdr` worker through Agent Bridge, never the standalone unit. Verify the replacement runs this checkout and passes its connection check. Check the changed behaviour with a harmless live case where possible; report fixture-only evidence separately.
