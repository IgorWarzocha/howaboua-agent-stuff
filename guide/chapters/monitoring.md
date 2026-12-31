# Follow a pull request through review

Use GitHub Watch to find out when a reviewer asks for changes and whether the automated checks pass. Pi can read the feedback and explain what needs your attention in the conversation where you asked.

## Check which GitHub account Pi will use

GitHub Watch reads GitHub through its command-line app, `gh`. Install [GitHub CLI](https://cli.github.com/) on the machine where Pi works. In Roam, the session's agent also needs **Work** on that machine.

In a terminal on that machine, check the active account:

```sh
gh auth status
```

If you're signed out, run the following command and follow the sign-in prompts. Use an account that can read the repository and its checks.

```sh
gh auth login
```

Ask the Roam owner to install [GitHub Watch for Roam](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/github-watch):

```sh
pi-roam plugin install npm:@howaboua/pi-roam-github-watch
```

For [terminal Pi](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/github-watch), install the extension instead, then start Pi:

```sh
pi install npm:@howaboua/pi-github-watch
```

## Watch the review and the checks separately

Open the pull request (PR) on GitHub and copy its address. A PR is the proposed change. An Actions run is one attempt to do something like build or test it. Watching the PR alone won't tell you when a run finishes.

Choose one conversation for follow-up. Paste the PR link there with this request:

> Watch this PR. When feedback arrives, read the discussion and tell me what the reviewer wants, with links. Check whether the latest changes already address it. Don't post replies, resolve threads or merge anything.

In the repository's **Actions** tab, open the run for that change and copy its address. It should look like `https://github.com/owner/repo/actions/runs/123`. Give Pi the full link for each run you care about. A number alone means an issue or PR.

> Watch this run too. If it fails, read the log and explain the first failure in plain English. List what you're watching.

Expect to see both links. A run that's already finished returns its result straight away instead of appearing on the list.

## Know when to expect news

Pi records the current state immediately. By default, the first scheduled PR check is seven minutes later. It includes existing unresolved review threads, but doesn't repeat old conversation comments. After that, checks normally run every minute. Actions runs and issues start on the one-minute schedule.

A new commit or fresh feedback can wake Pi. Replies from the account signed in to `gh` won't trigger an alert. Neither will resolving a thread on its own. If you're ready to decide whether to merge, ask Pi to read the current review threads and checks directly. Silence doesn't mean approval.

## Resume or stop a watch

In Roam, open **+ → Watch**. The pane needs **Manage watches** and session read access. With permission to send messages, you can pause, resume or cancel a watch.

In the released version of GitHub Watch for Roam, **Refresh watches** shows Roam's latest results without contacting GitHub. In the [development version](package-pi-roam-github-watch-dev.html), the pane updates as results arrive.

![The pull request and its build have separate watches. The issue below them is paused.](images/panel-github-watch.webp)

Roam keeps watches across restarts. If one pauses after an error, check the original machine, account and repository access, then resume it. In terminal Pi, switching sessions, reloading or quitting clears watches. Ask Pi to watch the same URLs again.

A PR watch stops on closure or merge. A run watch stops on completion, so ask again for a rerun. Issue watches continue even after closure. To stop just one, paste its URL with this request:

> Cancel the watch for this link and leave the others running.
