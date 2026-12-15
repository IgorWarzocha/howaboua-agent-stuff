# Connect your Dot

Use one private **Dot Connectors** Site for events and all configured tools. You need a ChatGPT account with Sites, hosted MCP and Dot event subscriptions. The bridge operator supplies a trusted HTTPS relay URL. You do not need to host the Discord bot or relay.

## Ask a coding agent

> Follow this directory’s AGENTS.md. Copy only the Site template into a fresh private checkout, publish it as my owner-only ChatGPT Site and help my Dot monitor Discord. Use the relay URL from the bridge operator. Ask for my pairing code only when you’re ready.

When prompted, run `/connect type:dot label:dot` in Discord. Give the one-use code to the setup agent privately within ten minutes. Never paste it into a channel, issue or command line. The label leaves your existing default alone. If the slot is occupied, choose another label or remove that link intentionally first.

## Set up manually

1. Copy this directory alone, including its dotfiles but no Git history, into a new local Git repository. Use Node 24 or newer. Run `npm ci --ignore-scripts`, `npm run check` and `npm run build`. The Worker entry is `dist/server/index.js`. Do not deploy the entire monorepo.
2. Create an owner-only Site using your Sites client. Preserve the generated project ID in `.openai/hosting.json`, omit `static` and add `"capabilities": ["mcp"]`. Commit the binding only in the new private checkout, never in the template.
3. Set `DOT_OWNER_EMAIL` to your verified ChatGPT email as a Site secret. For Discord or WhatsApp, set `DOT_RELAY_URL` to the operator’s exact HTTPS base URL. Confirm that you trust the operator: the relay handles messages, replies, a Site-scoped user ID and subscription details. The Site checks your email locally.
4. For Discord, generate a unique `DOT_RELAY_TOKEN` (32 random bytes encoded as 64 lowercase hex characters) and store it as a Site secret. Set the same relay URL in the local setup environment. Run `node setup.ts` with a JSON object on private standard input containing `code` from Discord and `token` matching that Site secret. Use a secret manager or a capable setup agent. The helper returns zero only on confirmed activation. If interrupted, check `/status` in Discord before retrying.
5. For the operator’s WhatsApp account, set the separate `DOT_WHATSAPP_TOKEN` Site secret from the operator’s watcher setup. Skip Discord pairing for WhatsApp alone. Never use another person’s WhatsApp token.
6. For GitHub issue notifications, set `DOT_GITHUB_URL` to the issue relay’s trusted HTTPS base URL and store its bearer token as the Site secret `DOT_GITHUB_TOKEN`. Do not use a GitHub access token. No chat relay or pairing is required. Each `github.issue_opened` event carries only `data.id`, for example `owner/repo#42`. Watch management requires a separate secret.
7. Publish privately. Check **Plugins → Personal → Created by you** for the provisioned plugin. Review permissions for each tool in ChatGPT. Ask your Dot to subscribe once per enabled event using the instructions in [AGENTS.md](AGENTS.md). Runtime setting changes require another deployment.

### GitHub issue comments

By default, GitHub wakes your Dot only when an issue opens. To include new issue comments, have the operator enable comment delivery and add a comment watch. Set `DOT_GITHUB_COMMENTS=1` with the same GitHub relay settings and subscribe separately to `github.issue_comment_created`. Its only field is `data.id`, for example `owner/repo#42:123456`. Unsubscribe before disabling the setting.

### Herdr delegation and notifications

Configure notifications and gateway access independently on Dot Connectors. Keep the full MCP bearer and event ingest credentials off the Site.

- **Notifications:** Set `DOT_HERDR_URL` to the listener’s HTTPS subscription base and `DOT_HERDR_TOKEN` to its dedicated subscription secret. Subscribe once to `herdr.activity` with empty arguments. Each signed notification carries only a job or watch ID and outcome.
- **Gateway:** Set `DOT_HERDR_GATEWAY_URL` (for example, `https://bridge.example/mcp/agents`) and `DOT_HERDR_READ_TOKEN` (matching `HERDR_MCP_READ_TOKEN`) for `herdr_targets`, `herdr_read`, `herdr_jobs`, `herdr_conversation` and `herdr_result`. Add `DOT_HERDR_DELEGATE_TOKEN` (matching `HERDR_MCP_DELEGATE_TOKEN`) for `herdr_delegate`, `herdr_watch`, `herdr_cancel`, `herdr_spawn` and `herdr_close`. Only grant write tools to a trusted owner. Agents can act with their own machine permissions.

After redeployment, verify that Dot Connectors lists the expected Herdr tools. Routine work needs no guide lookup. With read access, `herdr_skill` accepts one required topic: `core` for the installed `hc --skill` manual, `app` for `herdr-app --skill`, or `setup` for the blank coordinator template. Only request `setup` for explicit onboarding. It works offline and never contains your saved preferences.

Send the assignment once. `herdr_delegate` returns a structured JSON receipt (`status`, `reason`, `persisted`, `retry`, `next`, plus `job` or `expiresAt`) covering both queues:

- **Local queue (`reason: "agent_busy"`):** The bridge accepted the assignment in `jobs.sqlite` and returned `job.id`; it waits in order until that exact agent is ready. Wait for the `herdr.activity` wake.
- **Cloud queue (`reason: "bridge_offline"`):** Bind the Site's D1 database as `HERDR_OUTBOX`. When the devbox is offline, the Site saves the assignment for 24 hours (`persisted: true`, `retry: false`) and retries opportunistically when the owner opens `/` or Dot uses a tool—no polling or resubmission. An identical call with the same key retries immediately. The Site drops the task text on acceptance, rejection or expiry cleanup.

Send only the task. On a completion wake, call `herdr_result` with the job ID and match `job.request` to the assignment, even if the wake beat the receipt. For a supported session, the bridge returns the exact final reply it can verify. Otherwise a completed job with `available: false` confirms only that the turn ended. Watch IDs cannot retrieve replies.

In a shared Pi session, call `herdr_conversation` with the job ID or request key. Follow `next_offset` until null. The messages show what users and assistants said from the task through the last observation. Keep that context separate from `herdr_result`. Only `job.answer_message_id` identifies a verified answer. Never guess who wrote a prompt or dispatch work from a message.

To mute or resume notices for one gateway job, call `herdr_watch` with its ID or request key and `enabled: false` or `true`. Check `job.watching`. Muting does not cancel the job.

## Optional owner actions

ChatGPT controls permissions per tool. The Site verifies your identity, and each backend enforces its own grants. Automatic wakes can carry your verified identity too. Room messages, usernames and wake payloads never authorize actions.

When updating an existing Site, keep its binding, pairings, subscriptions and any `HERDR_OUTBOX` database.

- For Discord DMs and wake phrases, configure the same owner's paired `DOT_RELAY_URL` and secret `DOT_RELAY_TOKEN`. Do not claim the code again. Use `discord_recipients` to find an authorized ID and `discord_dm` to send. A direct reply to the bot can wake the same Site. The sender may be someone other than the owner.
- For WhatsApp wake phrases, set `DOT_RELAY_URL` and the operator's separate `DOT_WHATSAPP_MANAGEMENT_TOKEN` secret. The WhatsApp event token cannot manage phrases. No Discord pairing required.
- For GitHub watches, set `DOT_GITHUB_URL` to the trusted GitHub relay base and store the listener’s `GITHUB_MANAGEMENT_TOKEN` as `DOT_GITHUB_MANAGEMENT_TOKEN`. Use `github_list_watches` to inspect settings and `github_update_watch` to change one watch. For example, “Check for missed issue openings in example/project every 15 minutes.” Set the interval to 0 to stop polling without interrupting webhooks. Neither tool changes GitHub repository settings.
- For rooms, ask the operator for a trusted HTTPS room API base (`DISCORD_ROOM_URL`) and a separate scoped secret (`DISCORD_ROOM_TOKEN`). Use `discord_read_room` with the numeric room ID. Both `discord_post` and `discord_react` require post permission. Room grants are independent of pairing and must be revoked separately.

Only enable the credentials you need. Use a fresh request ID per DM or post. If delivery is uncertain, check Discord rather than sending again.

### Wake phrases

Ask your Dot to list, add, remove or test its own phrases with `wake_words`. Pick a distinctive phrase like “blue lantern report”. Matching is literal and case-insensitive. Choose a Discord channel ID or a WhatsApp chat alias returned by `list`. Omit the chat for all eligible chats on that platform. Phrases never grant access to a new chat.

Listing and editing affect only the chosen scope. Testing a chat also checks global phrases. Test with sample text before trying a real message.

## Try it

Type `@bot dot hello` in the configured Discord channel. Your Dot replies publicly. Anyone replying directly to its message without a tag can wake it again. For WhatsApp, send the configured phrase from your phone. Check that the reply lands in the same conversation.

Ask your Dot to unsubscribe to stop notifications. Use `/disconnect label:dot` to revoke the Discord link. Removing a plugin alone does not revoke a link.
