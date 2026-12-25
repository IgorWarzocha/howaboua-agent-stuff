# A version bump asks for a restart in plugins with external packages

**Bug in Roam** 1.12.0. The wider problem in 1.11.0, every plugin saying “needs install” after a version bump, is fixed.

## What happens

A plugin that lists packages under `chord.external` in its `package.json` asks for an install and a restart after any edit to that file, even if only the version number changed. **Apply** loads the new code, but the message stays until a restart.

Of ours those are Disca, the Codex provider, Live Voice, MCP and Skills. So every release of ours that bumps one of them asks people for a restart they don't need.

## How to see it

1. Install a plugin with `chord.external` from a folder.
2. Change `version` in its `package.json` and `plugin.json`.
3. Run `pi-roam plugin list`, then `pi-roam apply`, then `pi-roam plugin list` again. It says “needs install, then a restart” both times.

A plugin without `chord.external` clears the message at step 3.

## What we'd expect

Only a changed dependency asks for a restart.
