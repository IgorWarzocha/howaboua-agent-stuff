Use the root Bun lockfile. Name plugins `@howaboua/pi-roam-<directory>` so Changesets excludes them. Match the paired TUI package suffix exactly: `pi-codex-web-run` becomes `pi-roam-codex-web-run`. Keep them out of terminal bundles. Run `bun run check:roam` from the repo root after installing dependencies.

Use the public Pi Roam API and native UI components with semantic theme tokens. Keep server, worker and web responsibilities separate. Files and processes belong to the conversation's execution environment. Never replay an interrupted side effect.

Declare the host SDK as an optional peer so Bun skips npm resolution. Roam supplies it at runtime. Pin the development build only in `scripts/release.json`.
