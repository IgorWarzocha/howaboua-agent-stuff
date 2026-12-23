# Publishing a new Roam plugin

Each plugin has its own npm package and trusted publisher. Terminal bundles do not install Roam plugins. The Release workflow publishes every missing public workspace version and checks downloads for all public workspaces. Finish the first publication and trust setup **before merging** the change that activates a package.

## First publication

A new package starts at `0.0.0` in `package.json` (and `plugin.json` for Roam), with an empty changelog and a `minor` changeset. The release after the merge publishes it as `0.1.0` with its notes. `plugin check` warns about the missing changelog heading until then.

npm only accepts a trusted publisher for a package that exists, so a maintainer with two-factor authentication reserves the names first. Use npm 11.15 or later and run these from the repository root:

```sh
npm login
node scripts/new-npm-packages.mjs           # what is missing
node scripts/new-npm-packages.mjs publish   # placeholders, version 0.0.0
node scripts/new-npm-packages.mjs trust     # lets release.yml publish them
```

When npm opens the browser, choose to skip two-factor authentication for the next 5 minutes, or it asks for every package. `--dry-run` works with both steps.

**Run `trust` on the day of the release.** A new trusted publisher expires unless it [publishes within two days](https://docs.npmjs.com/trusted-publishers/). If that happens, run `trust` again. npm still lists the expired one, so the step replaces it. The step covers every package the Release workflow has never published, and no npm token is needed.

This trust applies to `release.yml` in the `npm-release` environment only. A preview tag runs `dev-publish.yml`, which needs separate permission.

## Subsequent versions

Add a changeset for each affected package, including both hosts when a shared change ships in both. Changesets updates the npm version. `bun run version-packages` also updates `plugin.json` and the bracketed headings that Roam uses for **What’s new**. The Release workflow uses the `npm-release` environment. Check publication and the npm downloads before treating the release as complete.
