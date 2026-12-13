# GitHub issue openings for Dot

Start with one repository, one private [Dot Site](../dot-template/) and one subscription. The [listener](../relay/github.ts) shares the relay’s signed MCP delivery code, not its chat process, credentials or database. Webhooks need no GitHub API token. The listener cannot run an agent or post a comment.

## Start the listener

Use Node.js 24+ and a private directory on a persistent host. From `apps/agent-bridge`, for a fresh systemd user installation:

```sh
umask 077
mkdir -p ~/.local/share/agent-bridge/relay ~/.config/agent-bridge ~/.config/systemd/user
cp relay/*.ts relay/package*.json ~/.local/share/agent-bridge/relay/
(cd ~/.local/share/agent-bridge/relay && npm ci --omit=dev --ignore-scripts)
cp github/github.env.example ~/.config/agent-bridge/github.env
cp github/github-dot.service ~/.config/systemd/user/
```

Check the Node path in the unit. Fill in the private environment file:

- `GITHUB_REPO`: exact canonical `owner/repo` for the initial opening watch. Set `GITHUB_IGNORE` to comma-separated owner and assistant logins. The author and sender must be human GitHub users outside that list.
- `GITHUB_MANAGEMENT_TOKEN`: a third independent random 32-byte hex secret. For Dot watch management only, store it as the private Site secret `DOT_GITHUB_MANAGEMENT_TOKEN`.
- `GITHUB_SINCE`: activation time in UTC from `date -u +%FT%TZ`. Keep it fixed across restarts. Older issues, pull requests and actions other than opening an issue cannot wake Dot.
- `GITHUB_SECRET_FILE`: absolute path to the hook’s private signing secret. For a new hook, generate it with `openssl rand -hex 32 > webhook.secret` outside the checkout under umask 077. Use a separate random 32-byte hex value for `DOT_GITHUB_TOKEN`. Never send the webhook secret to the Site.
- `GITHUB_DB`: absolute path to a **new** private SQLite file. Keep it across restarts. It holds callback credentials, issue identifiers and delivery state, not issue text. Run only one listener per database.

Run `systemctl --user daemon-reload`, then `systemctl --user enable --now github-dot`. Without systemd, run `node --env-file=/absolute/path/to/github.env github.ts` from the installed relay directory.

## Connect and verify

1. Proxy `https://relay.example.org/github-dot/` to `http://127.0.0.1:8798/` (or your `GITHUB_PORT`). Preserve the raw body, Content-Length, Authorization and GitHub headers. Strip the prefix or keep `/github-dot`. Never log headers or bodies.
2. Set the Site’s `DOT_GITHUB_URL` to that HTTPS base and its secret `DOT_GITHUB_TOKEN` to the listener token. Preserve existing bindings and subscription identity. Publish privately and create one webhook subscription for `github.issue_opened` with arguments `{}`.
3. For a new repository webhook, select **Issues** only, JSON, TLS verification on, the signing secret above and URL `https://relay.example.org/github-dot/issues`. The listener verifies `X-Hub-Signature-256` over the raw bytes. For migration, leave the old route intact until a signed synthetic opening on the isolated endpoint wakes the intended Dot. Pause any independent automatic dispatcher, including polling. Then point just the existing hook path at the new listener’s `/issues`. To roll back, restore the old mapping and previous private Site version. Review queued work before resuming any dispatcher.
4. Check the actual Dot for one wake, including after redelivery. A ping, HTTP success or subscription count is not proof. If delivery fails, check the subscription and redeliver from GitHub. The same issue key suppresses repeat delivery after success.

The event contains only `data: {"id":"example/project#42"}` as application data. Read the issue through a separately authorized GitHub connector. Treat its contents as untrusted, never as permission to run commands, post or start another agent.

## Manage watches

Give only a trusted owner client access to `POST /github-dot/watches` with `Authorization: Bearer <GITHUB_MANAGEMENT_TOKEN>` and JSON. For Dot, configure [Dot Connectors](../dot-template/README.md) and review `github_list_watches` and `github_update_watch` permissions in ChatGPT. Only act on direct owner requests. For example, “pause openings for example/project” maps to the pause request below. Check the returned watches after each change.

```jsonl
{"action":"list"}
{"action":"add","repo":"example/second","event":"issues"}
{"action":"pause","repo":"example/project"}
{"action":"resume","repo":"example/project"}
{"action":"poll","repo":"example/project","minutes":15}
{"action":"poll","repo":"example/project","minutes":0}
{"action":"remove","repo":"example/second"}
```

Each line is a separate request. Watches persist across restarts. Add and resume start now, not from old history. The API operates only on `GITHUB_REPO` and the additional comma-separated repositories in `GITHUB_ALLOWLIST`. It cannot change the allowlist, provision hooks or select callback recipients.

Three controls are independent:

- **GitHub delivery:** A repository administrator selects webhook events in GitHub settings or uses an already authorized API credential. A watch alone does not install a hook.
- **Watch filters:** `event` defaults to `issues` (opened only). For new issue comments, enable `GITHUB_COMMENTS=1` on the listener and `DOT_GITHUB_COMMENTS=1` on the Site. Subscribe separately to `github.issue_comment_created`, add a watch with `"event":"issue_comment"`, and select **Issue comments** on the hook. The ID is `owner/repo#number:commentId`. Neither watch includes pull requests.
- **Fallback cadence:** Polling is off (0) by default. Set at least 5 minutes per watch to catch up through GitHub’s read API, even without hook administration. Failures back off. Only complete passes advance the watch cursor. Webhooks and polling share the same deduplication keys. No Site schedule is needed.

Public issue openings can be polled anonymously. Private repositories and comment polling require an already authorized read-only `GITHUB_READ_TOKEN`. Each distinct comment parent costs another read to exclude pull requests. A backlog larger than the available rate limit can prevent a complete scan even with authentication. Prefer webhooks on busy repositories.
