# Set up a live review of this repository

From this monorepo checkout, refresh a disposable live review candidate using your existing host Pi login:

```sh
bun run sandbox:setup --name review --live-model openai-codex/gpt-6.2-sol
```

Add `--config sandbox.yaml` to create the environment first. The host needs Node 24 or newer and installed repository dependencies. The guest needs Bun, Node 24 or newer, Python 3, tar, make, g++, node-gyp, released [Herdr Core](https://github.com/herdrdev/herdr-core) 0.1.18 or newer (`hc`) and `fd` on PATH. Provision node-gyp explicitly, for example with `npm install --global node-gyp@13.1.0`, rather than relying on Bun's first-use auto-install during native builds. Install `fd` through your guest's package manager because Pi's automatic download can fail behind the VM network gateway. The command checks Core's version. Shepherdr supplies Pi status and session discovery directly inside Core terminals, without a separate integration installation. Allow the package registry and any build-download hosts required by the lockfile in your environment YAML.

The command snapshots tracked working files, including edits and deletions, verifies the transferred archive, installs from the frozen lockfile and builds PCC and the Sandbox controller. Untracked files and host credentials are not copied by default. Add new in-scope files to Git before refreshing. JJ-only workspaces use their working revision. Run the printed `hc run --bg` command inside the guest, then use `hc attach <returned-terminal>` for interactive Pi or open that terminal in a Herdr app connected to the guest Core. It uses the installed checkout's Pi with local PCC, Shepherdr, Notes and Board packages in an isolated agent directory. Launching Pi in an ordinary SSH shell does not establish Core integration.

Setup records Pi project trust for the copied candidate in that isolated agent directory. It does not trust the parent directory or other guest projects. This prevents a project-trust prompt from blocking unattended TUI startup.

Release acceptance must run the candidate's bundled native helpers without overrides. Verify that the guest can execute them before review. Replace an incompatible disposable guest rather than rebuilding helpers or setting `tools.customRustBinariesDir` to make it pass.

Each successful refresh replaces the previous disposable candidate under the guest workspace's `pi-stuff-review` directory. Agent preferences and guest-owned authentication remain in its separate `agent` directory. Failed preparation leaves the selected candidate unchanged. Existing services are not restarted. Stop active review agents before refreshing, then use the printed command to load the new files. The guest is a snapshot, not a live mirror of the host.

`--live-model` selects the smoke-test model without changing saved model preferences. Omit it only for an offline snapshot or a deliberately fixture-backed test. Such a setup is not live acceptance.

This refreshes the candidate, resolves only the selected provider's short-lived host access token through Pi, and stores it in the instance's private agent directory. Refresh credentials stay on the host. No credentials enter the source snapshot or a reusable template. Other guest credentials and host account and model preferences remain unchanged.

Live mode replaces that disposable guest provider's model override with a stored-token authentication resolver. Fixture endpoints, model definitions and keys are removed, so the candidate uses its normal Codex backend. It then requires one real generated response and reports provider token usage. An auth-readiness flag alone does not pass this check. This verifies live access, not multi-agent cache acceptance.

The command prints the access-token expiry. The guest cannot refresh this token. Rerun the same command to resynchronise after expiry, a host account change or an authentication failure. Use the same guest Core and isolated agent directory for subsequent review sessions. Existing legacy Herdr TUI sessions cannot be reused as Core terminals. Setup removes its previous legacy Pi status-extension entry from the isolated settings but does not change global Pi settings or sandbox services. A failed live check leaves the refreshed candidate selected but does not report it as live-ready.

