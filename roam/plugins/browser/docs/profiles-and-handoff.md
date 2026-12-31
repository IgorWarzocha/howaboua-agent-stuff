# Browser profiles, readiness, and handoff

Use the `howaboua__browser__settings__browser` tool on permitted machines to browse in Chromium tabs that people can watch and take over.

## Profiles

- **`agent`** (default): persistent Chromium profile shared across sessions on the machine. Stays signed in for routine agent work.
- **`private`**: ephemeral incognito context forgotten as soon as its last tab closes.
- **`user`**: the person's everyday browser (Ardia or configured CDP endpoint). Available only when `allowUser` is enabled on the place's `Browser` settings.

## Passive readiness check

Call `{ action: "status" }` (optionally with `host`) before opening tabs or choosing a profile. It checks whether the agent browser is running or installed, and (when `allowUser` is enabled) whether the personal browser's CDP endpoint or Ardia is reachable. It never launches Chromium and never exposes cookies or auth headers.

## Requesting personal browser access

If `profile: "user"` is disabled (`allowUser: false`), do not ask the user to hunt through Settings. Raise Roam's native thing request:

- Tool: `pi__things__workspace__request`
- Kind: `howaboua.browser.settings`
- Prefill: `{ name: "Browser", input: { allowUser: true } }`

## Asking the user to act in a tab

When a page needs sign-in, 2FA, CAPTCHA, or manual confirmation:

1. Call `{ action: "request_input", ref_id: "<tab-id>", note: "<what you need>" }` (single action only).
2. Explain briefly in chat what needs doing and end your turn.

Roam delivers the request to the user's Inbox (works on desktop and phone) and highlights the tab in the Browser side pane. When the user clicks **Done** in Inbox or hands the tab back in the Browser pane, your turn resumes automatically.

## Transfer Roam Things

For a file input on the main page, use `upload` with the tab’s `ref_id`, the input’s `id` or `selector`, the expected `origin` and `things: [id]`. Images, WAV clips and Markdown documents share a 16 MiB limit. Uploads use neutral filenames.

To save a supported link in the session, use `download` with `ref_id` and the absolute `url`. The link must have the page’s origin. Redirects aren’t followed. Images and PCM WAV clips can be up to 16 MiB. For plain text or Markdown, add `as: "document"` (UTF-8, 2 MiB, no HTML tags). The result includes the new Thing ID. Clicking a link does not import it automatically.
