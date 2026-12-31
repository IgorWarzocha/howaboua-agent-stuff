---
"@howaboua/pi-roam-github-watch": patch
---

**FEATURES**

- In **Settings → This Pi → GitHub Watch**, owners can watch public GitHub repositories for new issues and pull requests. Pick a Feed and a bot to mention. Checks run every 15 minutes without a chat or webhook.
- Turn on **Post updates to Feed** in GitHub Watch settings to share updates from new and existing watches. By default, updates stay in chat.
- Configure GitHub webhook secrets in **Settings → This Pi** (stored in Roam’s Secrets vault alongside your public webhook URL) while keeping existing secret files working as a fallback.
- Agents can inspect active GitHub Watch settings (`config`) and propose project overrides via Roam’s prefilled Make request form.
- Sharing a place with Feed updates enabled now shows a reminder on the Share screen.
- With Routines installed, watch updates can trigger session event routines (`on github:<repo>#<number>`) for zero-token triage before waking the agent.
- The Watches pane now updates reactively instead of polling every 15 seconds.

**CHANGES**

- GitHub Watch skips repeated watch list scans while no checks are due.
- Agents now see when to stop watching and how to cancel just that watch.

**FIXES**

- Cancellation examples show the arguments to use even when the tool has a different name.
- Agents see the reminder to watch each Actions run separately from the pull request before they start watching.
- GitHub Watch tools keep clean `github_watch` and `github_watch_config` names under PCC instead of `github_watch_github_watch`.
