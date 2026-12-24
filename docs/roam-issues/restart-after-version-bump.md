# “Run npm install, then restart” after a version bump

**Bug in Roam** 1.11.0. **Mostly fixed upstream on December 23, 2026, not released yet.** Don't file it. Check again after the next Roam release.

## What happens

Any edit to a plugin's `package.json` marks it “needs install” and asks for `npm install` and a restart, even if only the version number changed. Every release of ours does that to the plugins it bumps.

**Apply** still loads the plugin's new code. Only the message stays, until a restart or until you remove and add the plugin again.

## How to see it

1. Install a plugin from a folder.
2. Change `version` in its `package.json`.
3. Run `pi-roam plugin sources`, then `pi-roam apply`, then `pi-roam plugin sources` again. The message is there both times.

## The fix

[39c5398916](https://github.com/earendil-works/pi/commit/39c5398916), [9e875e6401](https://github.com/earendil-works/pi/commit/9e875e6401) and [8ebc99e5ad](https://github.com/earendil-works/pi/commit/8ebc99e5ad): **Apply** clears the message when npm's lockfile shows the install, or when there's no npm lockfile, as in our plugin folders, which use Bun.

## What may be left

A plugin that lists packages under `chord.external` still needs a restart after any edit to its `package.json`, a version bump too. Of ours those are Disca, the Codex provider, Live Voice, MCP and Skills. So a release of ours would still ask for one restart. That part may be worth an issue: only a changed dependency should need it.

After the update, try the steps above and drop the note about restarts from `roam/plugins/AGENTS.md`.
