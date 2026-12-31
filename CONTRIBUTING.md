# Contributing

Fixes, ideas and weird edge cases welcome. Agents did a lot of the typing here, so yours is welcome too, as long as you have run the result yourself.

- **Small fix?** Open a pull request.
- **New feature, new package or a change in how something behaves?** [Open an issue](https://github.com/IgorWarzocha/howaboua-agent-stuff/issues/new/choose) first. It saves you building something that won't be merged.
- **Security problem?** Report it [privately](https://github.com/IgorWarzocha/howaboua-agent-stuff/security/advisories/new), not in an issue.

## Set up

You need Git, the Node.js version in `.node-version` and [Bun](https://bun.sh). Rust only if you touch the native helpers.

```bash
git clone https://github.com/<you>/howaboua-agent-stuff
cd howaboua-agent-stuff
git switch dev
npm run install:ci
git switch -c my-fix
```

**Branch from `dev` and open the pull request against `dev`.** `main` only holds what has been released, and it can be far behind. If you fork on GitHub, untick "Copy the main branch only".

## Where things live

| Folder          | What's in it                              |
| --------------- | ----------------------------------------- |
| `pi/extensions` | Extensions for Pi in the terminal         |
| `roam/plugins`  | Plugins for Pi Roam                       |
| `shared`        | Code that both use                        |
| `pi/shared`     | Code that several terminal extensions use |
| `skills`        | Skill packages                            |
| `mcp`           | Servers that work without Pi              |
| `apps`          | Agent Bridge and the Herdr apps           |

Many extensions exist twice, once for the terminal and once for Roam. Fix a bug in both when both have it. If the fix belongs in `shared`, you only write it once.

Every package gets its own copy of the shared code, in a `shared` folder that Git ignores. Edit the original. The copies are overwritten by `bun run sync:shared`.

## Try it

```bash
pi -e ./pi/extensions/ask
pi-roam plugin install ./roam/plugins/ask
```

After a change, restart Pi, or run `pi-roam apply` for Roam. Turn off your installed copy of the same extension while you test.

## Before you push

Say what changes for the person using it:

```bash
bun changeset -- --fix "Ask keeps your half-written comment when you switch questions."
```

Use `--breaking` when a supported workflow stops working, people lose meaningful data or access, or they must migrate or adapt their code. Use `--feature` for a new capability, `--change` for different behaviour (including defaults), and `--fix` for a defect.

This adds a note for each package you changed, and those notes become the changelog. Commit them with your change.

**Pushing runs every check** on your machine first, so there's no CI to wait for on your pull request. It needs a clean checkout and takes a minute or so. Installing sets this up. Run it by hand with `bun run check:push`, and fix formatting with `bunx oxfmt --write <files>`.

Please don't skip it. If it fails for a reason that isn't yours, say so in the pull request.

## House rules

- **Latest Pi and Pi Roam only.** No fallbacks for older versions.
- **One thing per pull request.** Leave out drive-by refactors and reformatting.
- **No built binaries.** Change the Rust source, and they are rebuilt after merging. Push with `NATIVE_BUILD_PENDING=codex` (or `grok`) in front, so the hook lets old binaries pass.
- **No new test files** unless we agreed on one. Say how you tried it instead.
- **New dependencies need a reason,** and an exact version.
- **Plugins are in English only** for now.
- **No personal paths, names or tokens,** including in screenshots and logs.

Each folder's `AGENTS.md` has the finer points. Your agent will read them. You're welcome to as well.

## What happens next

Someone reads it and tries it. Merged work goes to `dev` and ships with the next release. Not everything gets merged. If it doesn't fit, it can still be a great package of your own.

Your contribution is covered by the [MIT licence](./LICENSE) of this repository.
