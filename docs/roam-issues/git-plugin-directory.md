# Install one Roam plugin from a Git repository

**Proposal for Roam.** Checked with Pi Roam 1.12.0.

## What happens

Roam treats the repository as one source. A branch or commit selects a revision, not a separate source. There’s no way to select one plugin directory and update it independently.

## How to see it

1. In a disposable repository, put two self-contained plugins under `plugins/a` and `plugins/b`. Add a symbolic link outside those directories.
2. Stage the repository as a Git source. Roam rejects the link before looking for plugins. Marking it `export-ignore` doesn’t help because Roam checks out Git rather than downloading an archive.
3. Remove the link. Without a root plugin declaration, discovery fails. Set `chord.plugins` in the root package to `["plugins/*"]`. Roam now discovers both plugins together.

## What we’d like

This request is for directory selection only. Keep install scripts disabled. The publisher is responsible for including any generated files in the selected directory.

Let the installer select a directory within a repository. Treat the repository and directory together as the source identity. Updating one plugin shouldn’t change the other.

Keep the existing safety checks inside the selected tree. Reject paths that escape the checkout and links in the path to the directory. An unrelated link elsewhere in the repository shouldn’t prevent installation.

## Where

Roam’s `plugin-sources/staging.js` delegates Git staging to Chord’s `node/plugins/install.js`. The checkout is validated before manifest discovery.

## What we do meanwhile

The plugin guide shows npm workspaces in layout E. We publish each plugin as its own npm package so Roam can update them independently. The missing case is trying one plugin at a Git revision before it’s published.

In the checkout we tested, 25 of 27 plugins needed generated shared files. Until we ship those files in Git, clone the repository and follow the individual plugin’s setup steps in the guide. Keep that checkout in place.
