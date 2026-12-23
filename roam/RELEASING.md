# Publishing a new Roam plugin

Each plugin has its own npm package and trusted publisher. Terminal bundles do not install Roam plugins. The Release workflow publishes every missing public workspace version and checks downloads for all public workspaces. Finish the first publication and trust setup **before merging** the change that activates a package.

## First publication

1. Use the repository’s Node and Bun versions. Run `bun install --frozen-lockfile` and `bun run check:roam`. Review `npm pack --dry-run` in the plugin directory, including the shared sources. A new plugin starts at `0.0.0` in `package.json` and `plugin.json`, with an empty changelog and a `minor` changeset. The release after the merge then publishes it as `0.1.0` with its notes. `plugin check` warns about the missing changelog heading until then.
2. An npm maintainer with two-factor authentication must publish `0.0.0` from the plugin directory with `npm publish --access public`. This makes the package public. Verify it with `npm view <package>@<version> version`. npm requires the package to exist before it accepts a trusted publisher.
3. Add the trusted publisher shortly before the next release. Run the following once per new package, substituting its npm name:

```sh
npm trust github @howaboua/pi-roam-ask \
  --repo IgorWarzocha/howaboua-agent-stuff --file release.yml \
  --env npm-release --allow-publish
```

Use npm 11.15 or later. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) requires a successful trusted publish within two days of setup. The initial manual publication does not count. No long-lived npm token is required. This trust applies to `release.yml` only. A preview tag runs `dev-publish.yml`, which needs separate permission.

## Subsequent versions

Add a changeset for each affected package, including both hosts when a shared change ships in both. Changesets updates the npm version. `bun run version-packages` also updates `plugin.json` and the bracketed headings that Roam uses for **What’s new**. The Release workflow uses the `npm-release` environment. Check publication and the npm downloads before treating the release as complete.
