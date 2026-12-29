# GitHub Watch: Watches and Webhooks

## Public repository alerts

With Feed and Bots installed, open **Settings → This Pi → GitHub Watch** as the Pi owner. Enter a public `github.com` repository as `owner/repo`. Pick issues, pull requests or both. Choose a project’s Feed or **Global** (everyone on this Pi), then select a bot.

The first check skips existing items. GitHub Watch checks up to eight repositories every 15 minutes without a chat, GitHub login or webhook. GitHub rate limits can delay checks. Resuming a paused alert catches up from its last check, within the newest 100 visible items per repository.

Each update groups new items into one post with up to five links and a count. Feed permissions and bot wake limits still apply. Use a conversation watch for follow-up comments, reviews or Actions runs.

## Tools

- `howaboua__github_watch__settings__config`: Read effective settings in the current place (`thing`, `name`, `enabled`, `repoFilter`, `ghHost`, `postToFeed`, `webhookConfigured`). Available even when `enabled` is `false`.
- `howaboua__github_watch__settings__github_watch`: Start, inspect, or cancel conversation-scoped watches for GitHub pull requests, issues, and Actions runs (`action: "watch" | "status" | "cancel"`). Watch PRs and Actions runs separately.

## Requesting Settings Changes

When GitHub Watch is disabled or needs a different `repoFilter`, `ghHost`, or `postToFeed` override in the current place, raise a prefilled Make request instead of directing the user to Settings:

```
pi__things__workspace__request({
  kind: "howaboua.github-watch.settings",
  prefill: {
    name: "GitHub Watch",
    input: { enabled: true, repoFilter: "owner/repo", postToFeed: false }
  }
})
```

## Webhooks

GitHub App webhooks accelerate delivery for `github.com` watches (`POST /howaboua/github-watch/webhook`):

- Owners configure the webhook secret in **This Pi → GitHub Watch** (`pi.secrets` Vault) and copy the displayed public webhook URL.
- Saving or clearing a Vault secret takes effect immediately without restarting Pi.
- When no Vault secret is stored, Pi falls back to `HOWABOUA_GITHUB_WEBHOOK_SECRET_FILE` (absolute path to a mode `0600` owner-only file).
- Without a webhook secret, polling remains active and `POST /howaboua/github-watch/webhook` returns `404`.

## Event-Triggered Triage

When a session has an active event-triggered routine subscribed to `on github:<owner/repo>#<number>` (or a matching prefix such as `on github:<owner/repo>*`), GitHub Watch emits the update event to that routine and records a quiet notice in the conversation instead of waking the model immediately. If no routine matches, updates wake the conversation as usual.
