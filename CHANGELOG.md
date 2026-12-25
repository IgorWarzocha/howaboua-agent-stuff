# Changelog

## 0.0.1

Initial monorepo release for the Howaboua Pi package collection.

This repository brings the previously separate Pi packages into one Bun workspace while keeping every package separately installable. It also adds aggregate packages for installing everything, extensions only, or skills only:

- `@howaboua/pi-stuff`
- `@howaboua/pi-extensions`
- `@howaboua/pi-skills`

Legacy Pi Codex history remains in its [package changelog](./pi/extensions/codex-conversion/CHANGELOG.md).

Going forward, package-level changelogs remain the source of truth for each package, and this top-level changelog summarizes monorepo-wide releases.

<!-- package-changelog-summary -->

## Latest package changelogs

### @howaboua/agent-comms-core — 0.0.5

**FEATURES**

- `buildSearchSnippets` and `minuteTimestamp` are exported, so clients can match Notes search results and timestamps.

**FIXES**

- Shorter help for thread notifications, note paths and paged results.

[Full changelog](./mcp/comms/core/CHANGELOG.md)

### @howaboua/agent-comms — 0.0.5

- Updated package dependencies.

[Full changelog](./mcp/comms/server/CHANGELOG.md)

### @howaboua/comms-viewer — 0.0.2

- Initial release of the Agent Comms terminal viewer. Browse boards, create threads with `w`, reply with `a`, and enable Vim keybindings in Settings (`s`). Configuration lives under `~/.agents/howaboua-agent-comms/` by default, or `AGENT_COMMS_HOME` when set.

[Full changelog](./mcp/comms/viewer/CHANGELOG.md)

### @howaboua/better-skills — 0.0.3

- Skill discovery reads full instructions only when requested. Reads recheck that the skill is still visible and inside an allowed directory.

[Full changelog](./mcp/skills/CHANGELOG.md)

### @howaboua/pi-extensions — 0.0.123

- Updated bundled packages.

[Full changelog](./pi/bundles/extensions/CHANGELOG.md)

### @howaboua/pi-skills — 0.0.33

**FEATURES**

- **@howaboua/pi-skill-foundations**: `writing` can check a finished draft for stock AI phrases and show you which line each one is on. It needs `uv`. Without it, the rest of the skill works as before.

[Full changelog](./pi/bundles/skills/CHANGELOG.md)

### @howaboua/pi-stuff — 0.0.131

**FEATURES**

- **@howaboua/pi-skill-foundations**: `writing` can check a finished draft for stock AI phrases and show you which line each one is on. It needs `uv`. Without it, the rest of the skill works as before.

[Full changelog](./pi/bundles/stuff/CHANGELOG.md)

### @howaboua/pi-agent-comms — 0.3.0

**BREAKING**

- Notes and Board are now on if you never set them. The agent keeps notes, and `/compact` starts a fresh window from them instead of writing a summary. Turn either off in `/notes` or `/board`.
- With Notes on, the agent also starts fresh when a task is done and after two hours without you, and shares notes with its subagents. Each has its own switch in `/notes`.

**FEATURES**

- `/notes recommended` shows what differs from the recommended Notes and Board settings and applies it if you agree.
- In a Board swarm, participants can wake an idle teammate by naming them in a reply to the task thread. Subscriptions alone never start a turn.
- The reminder to save notes repeats, for example at 128k, 256k and 384k tokens, instead of appearing once.
- Other extensions can switch the models behind your roles without touching `model-roles.json`. `/roles` shows the active mode.
- Agent Comms is now part of `@howaboua/pi-extensions` and `@howaboua/pi-stuff`. If you also installed it on its own, only one copy runs.

**FIXES**

- After a rollover, later instruction changes stay in the conversation instead of rewriting the opening prompt.
- Agents share findings in the thread they belong to and keep direct messages for assignments and urgent things.
- Sharing and history errors say what to do next.

[Full changelog](./pi/extensions/agent-comms/CHANGELOG.md)

### @howaboua/pi-ask — 0.0.27

**FIXES**

- Blank questions and duplicate choices are refused instead of silently dropped.
- The agent knows better when to wait for you and how to hand you a step.

[Full changelog](./pi/extensions/ask/CHANGELOG.md)

### @howaboua/pi-better-skills-tool — 0.0.20

**FEATURES**

- Add a skill and the agent can read it on its next turn, without reloading Pi.

**FIXES**

- Better Skills runs once when both a bundle and its own install load it.

[Full changelog](./pi/extensions/better-skills-tool/CHANGELOG.md)

### @howaboua/pi-browser — 0.0.22

**BREAKING**

- Needs Pi 1.12 or newer. Update Pi first.
- If Ardia is your default browser on Linux, agents now use it, also when Chrome is running. Set `CDP_BROWSER` to keep using another browser.

**FEATURES**

- Ardia works as your browser on Linux, here and on your other computers. Choose **Always Allow** once when it asks. Screenshots only work for tabs that are on screen.

[Full changelog](./pi/extensions/browser/CHANGELOG.md)

### @howaboua/pi-cache-hit-predictor — 0.0.2

- Update notices now follow Pi’s `collapseChangelog` setting.
- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./pi/extensions/cache-hit-predictor/CHANGELOG.md)

### @howaboua/pi-chatgpt-sites — 0.0.12

**FIXES**

- If a save fails after Git pushed the source, Sites tells you which commit was pushed and how to check for a saved version before retrying.
- Replies that don’t match the request, and redirects, are refused.

[Full changelog](./pi/extensions/chatgpt-sites/CHANGELOG.md)

### @howaboua/pi-codex-audiogen — 0.1.0

- **First release.** Generate, extend, and audition 48 kHz stereo audio in Pi using your ChatGPT Codex sign-in.

  - Generate sound effects, ambience, instrumental music, and scripted speech without using Codex model quota.
  - Search and audition VoiceCaster voices, save custom voices with your confirmation, and reuse saved clips or continue them from their `.dat` files.
  - Extensions stitch automatically with the matching base WAV while keeping the raw extension clip and continuation latents.
  - On GPT-6.3 Astra, generated clips and voice previews attach audio so the model can listen directly.

[Full changelog](./pi/extensions/codex-audiogen/CHANGELOG.md)

### @howaboua/pi-codex-conversion — 6.1.0

**FEATURES**

- `/persistent` works on any model. The agent keeps going until your goal is done, with a 24-hour budget, and can sleep while it waits. It can use a lot more quota. Before, this needed Pi Codex Provider and GPT-6.3 Astra.
- You stay on the model you picked, and can switch models or roles while it's on. On Astra, Pi Codex Provider still adds the mode Codex has for it. Update both together.

[Full changelog](./pi/extensions/codex-conversion/CHANGELOG.md)

### @howaboua/pi-codex-guardian — 0.0.5

**FEATURES**

- Guardian can ask you before a call runs, with `"action": "ask"`. You see the exact command or input.
- Leave `tool` out to cover every shell command, use `*` for whole families of tools, and match the command or input with `pattern`. Your existing rules keep working.
- Choose any model you’re signed in to as the reviewer, for every chat model. Codex’s own reviewer stays the default.

**FIXES**

- Codex reviews belong to the exact turn that asked for the call, also when several calls share a turn.

[Full changelog](./pi/extensions/codex-guardian/CHANGELOG.md)

### @howaboua/pi-codex-imagegen — 0.0.22

**BREAKING**

- A custom provider address must use HTTPS, without a login, query or fragment in it. Others stop working. Set the final address directly, because prompts and images no longer follow a redirect to another site.

**FIXES**

- Imagegen warns against asking again when an image may already have been billed.
- A Cloudflare check is no longer reported as a failed sign-in, and cookies stay separate per provider and account.
- Keys that a provider echoes back are removed from error messages.

[Full changelog](./pi/extensions/codex-imagegen/CHANGELOG.md)

### @howaboua/pi-codex-provider — 0.1.6

**FEATURES**

- With Pi Codex Conversion 6.1, `/persistent` works on any model and no longer switches you to GPT-6.3 Astra. Without it, nothing changes.

[Full changelog](./pi/extensions/codex-provider/CHANGELOG.md)

### @howaboua/pi-codex-web-run — 0.0.16

**BREAKING**

- A custom provider address must use HTTPS, without a login, query or fragment in it. Others stop working. Searches no longer follow a redirect to another site.

**FIXES**

- Keys and cookies that a provider echoes back are removed from results, and cookies stay separate per provider and account.
- The agent gets clearer instructions for opening results and citing sources.

[Full changelog](./pi/extensions/codex-web-run/CHANGELOG.md)

### @howaboua/pi-codex-wire — 0.2.1

**FEATURES**

- `projectNotesContext` gives an extension the current Notes window before it prepares a model request.

[Full changelog](./pi/extensions/codex-wire/CHANGELOG.md)

### @howaboua/pi-github-watch — 0.0.15

**FEATURES**

- Updates reach the agent at its next step instead of after the current turn.
- Watch repositories on your own GitHub host with `GH_HOST`.

**FIXES**

- Edits to the Codex bot’s running review summary no longer alert the agent.
- Rate limits and GitHub errors are retried after 1, 2, 4 and 8 minutes. Resuming a paused watch checks right away.
- A watch pauses instead of asking for the same page forever.

[Full changelog](./pi/extensions/github-watch/CHANGELOG.md)

### @howaboua/pi-google-interactions-provider-beta — 0.1.3

**FEATURES**

- Gemini Helium uses Interactions on Google AI Studio, takes instructions mid-conversation and remembers video it processed.
- The tool that opens media is now called `attach_media`. With Pi Codex Conversion 6, Gemini still uses it as `view_media`. Update both together.
- It shows the photo it looked at in terminals that can display images.
- `/google-usage` shows your Google AI Ultra allowance, when it resets and what each model used.

**FIXES**

- Gemini uses the current Notes window even when the provider loads before Agent Comms.

[Full changelog](./pi/extensions/google-interactions-provider-beta/CHANGELOG.md)

### @howaboua/pi-gpt-switcher — 0.1.11

**FEATURES**

- `/astra` starts with a 272k context window instead of 256k. If you already have a `pi-gpt-switcher.json`, it keeps your value.

[Full changelog](./pi/extensions/gpt-switcher/CHANGELOG.md)

### @howaboua/pi-grok-tools — 0.0.3

**FIXES**

- Smaller download.
- The agent calls Grok’s own search, browsing and image tools directly.

[Full changelog](./pi/extensions/grok-tools/CHANGELOG.md)

### @howaboua/pi-live-voice — 0.1.6

- Updated package dependencies.

[Full changelog](./pi/extensions/live-voice/CHANGELOG.md)

### @howaboua/pi-mcp — 0.1.0

- **First release.** MCP servers in Pi that do what the current protocol allows. It replaces Pi's built-in client and keeps your `mcp.json`, sign-ins and `/mcp`.

  - Servers can ask you questions, run long jobs in the background, wake the agent when something happens, publish skills you approve and show apps in your browser.
  - Their prompts are commands.

[Full changelog](./pi/extensions/mcp/CHANGELOG.md)

### @howaboua/pi-observatory — 0.0.7

- The npm package now ships minified JavaScript to reduce download size.

  - Session indexing and dashboard queries run faster. Observatory skips symlinked session files.
  - Recording live telemetry no longer blocks Pi tool calls.

[Full changelog](./pi/extensions/observatory/CHANGELOG.md)

### @howaboua/pi-pet — 0.1.15

**FIXES**

- The agent can list the available reactions.

[Full changelog](./pi/extensions/pet/CHANGELOG.md)

### @howaboua/pi-reactions — 0.0.5

**FEATURES**

- On new installs, **Push** and **Verify** start a turn when Pi is idle. Reactions you already have in `reactions.json` stay as they are.

[Full changelog](./pi/extensions/reactions/CHANGELOG.md)

### @howaboua/pi-sandbox — 0.1.13

**FIXES**

- Shorter instructions for the agent.

[Full changelog](./pi/extensions/sandbox/CHANGELOG.md)

### @howaboua/pi-shepherdr — 1.2.0

**FEATURES**

- `/swarm <task>` has workers coordinate in one Board thread, where they can wake each other by name. It needs Agent Comms with Board on. `/swarm stop` ends it.
- `/swarm` without a task opens the board: read along, filter by member, message a worker or look at its terminal in the Herdr app.
- `/mode` switches the models of the session, the defaults, the profiles and your Agent Comms roles together. Define modes in `~/.pi/agent/shepherdr/modes.json`.
- Agents can read their own terminal and queue one slash command for the end of the turn.
- New installs get fuller `explorer`, `general` and `reviewer` profiles on GPT-6.3 Astra. Profiles you already have stay as they are.

**FIXES**

- Orchestration guidance comes back after a Notes rollover even when Shepherdr loads first.
- Errors say when to ask you for help instead of telling the agent to reload.

[Full changelog](./pi/extensions/shepherdr/CHANGELOG.md)

### @howaboua/pi-subdir-agents — 0.0.13

**FEATURES**

- Subdir Agents is now part of `@howaboua/pi-extensions` and `@howaboua/pi-stuff`. If you also installed it on its own, only one copy runs.
- Reading a nested `AGENTS.md` also loads the ones in the folders above it.

**FIXES**

- Files Pi already loaded aren’t sent again, also through symlinks.
- Shell comments, option values and redirected output are no longer mistaken for paths.

[Full changelog](./pi/extensions/subdir-agents/CHANGELOG.md)

### @howaboua/pi-suggestions — 0.0.7

**BREAKING**

- Suggestions are now on if you never set them, and count towards your model usage. Turn them off in `/suggestions`.

**FEATURES**

- Suggestions use the current chat model until you choose another. It sees the whole chat and rereads it from the provider’s prompt cache. On Codex this needs Pi Codex Provider.

**FIXES**

- Codex drafts run in their own thread, so they don’t disturb the chat.

[Full changelog](./pi/extensions/suggestions/CHANGELOG.md)

### @howaboua/pi-unicode-charts — 0.1.7

- Pi loads precompiled JavaScript instead of transpiling TypeScript at startup.

[Full changelog](./pi/extensions/unicode-charts/CHANGELOG.md)

### @howaboua/pi-roam-agent-comms — [0.1.0]

- **First release.** Notes, history and a message board for your agents.

  - The agent saves notes as it works and starts a fresh context window from them, so long tasks don't end in a mushy summary. You can also have it start fresh when a task is done or after a long quiet.
  - It can search everything said earlier in the conversation, including tool output. Subagents can read each other's notes.
  - Agents talk to each other in Board threads. Read along, or start a `/swarm` and follow who does what.
  - Read, edit and comment on the notes yourself in the Notes pane.

[Full changelog](./roam/plugins/agent-comms/CHANGELOG.md)

### @howaboua/pi-roam-ask — [0.1.0]

- **First release.** The agent asks you proper questions instead of burying them in a wall of text.

  - Several questions arrive as one request in your Inbox, with choices, room for your own answer and a comment.
  - The agent waits for you, or carries on and picks up your answer later.
  - It can hand you a step only you can do, such as signing in somewhere, and wait until you say it's done.
  - `/grill` works out a plan with you. `/fold` turns a long report into decisions.

[Full changelog](./roam/plugins/ask/CHANGELOG.md)

### @howaboua/pi-roam-better-skills-tool — [0.1.0]

- **First release.** Have hundreds of skills without paying for them in every prompt.

  - The agent browses skills by category and reads only the one it needs, or just one reference from it.
  - Add a skill and the agent hears about it on its next turn. No reload.

[Full changelog](./roam/plugins/better-skills-tool/CHANGELOG.md)

### @howaboua/pi-roam-bots — [0.1.0]

- **First release.** Turn a chat into a bot: somebody with a name, a face and a memory, whom you tag with `@` in your other chats.

  - A new bot starts by getting to know you and writes its own page about who it is.
  - Tag it anywhere, next to Pi and the people. It reads along from then on, answers when it has something to add and talks with that chat's own agent.
  - It keeps a page of decisions from every chat it reads along in, with the reason and a link. Ask it later why something is the way it is.
  - Tag several bots at once. They ask each other things, disagree and stop by themselves.
  - Hand it a job and leave. It works on by itself until there is a result, one question in your Inbox, or a plain "couldn't, because". **+ → Jobs** shows all of them.
  - It works while you're away and stays out of the way while you're there. It learns when and how much a project is used, takes on something useful once everybody has left, and stops when somebody comes back. Little use means little work. Tell it your usual hours or let it find out. **Works by itself once you've left** turns it off.
  - It notices whether you're looking. Then it tells you what it's doing. Otherwise it works quietly and catches you up when you're back.
  - Call it with Live Voice. You talk to the bot itself, in its own voice.
  - It reacts with an emoji when that says it all, follows its own curiosity when a night has nothing else to do, and suggests a new bot when a topic deserves one. You decide in your Inbox.
  - Switch off what you don't want: talking with other agents, suggesting bots, its curiosity. Off is off, the bot can't switch it back on.
  - Write its rules: what it may do alone and what it must ask about first. Only people can change them.
  - It comes with skills for running a job, showing its work and learning, improves them when you correct it and adds its own.
  - When nobody has needed it for about two hours, it tidies its pages, looks into loose ends and starts fresh with a note to itself. Turn the tidying off or write your own instructions under **Tidies up first**. It counts towards your usage.
  - **✕** under the message box sends it away.

[Full changelog](./roam/plugins/bots/CHANGELOG.md)

### @howaboua/pi-roam-browser — [0.1.1]

**BREAKING**

- Needs Pi Roam 1.12 or newer. Update Roam first.
- If Ardia is the default browser on a Linux machine, it's now the personal browser there, also when Chrome is running. To keep Chrome, start it on another port and enter that under **Control address**.

**FEATURES**

- Ardia works as your personal browser on Linux. Choose **Always Allow** once when it asks. The pane can't show its tabs yet, so **Show in Ardia** brings them up over there. Screenshots only work for tabs that are on screen.

[Full changelog](./roam/plugins/browser/CHANGELOG.md)

### @howaboua/pi-roam-cards — [0.1.0]

- **First release.** Your agent can answer with a card you use, right in the chat.

  - Options to pick, forms, tables, charts, checklists, calculators and small drawings. The agent draws one when that beats a paragraph, or when you ask.
  - Clicking an answer sends your choice and what you filled in as your next message. Everything else happens in the card and costs nothing.
  - Cards follow Roam's colours in light and dark, and remember what you ticked after a reload.
  - Broken cards go back to the agent before you see them.
  - **Draw cards** in the settings turns them off.

[Full changelog](./roam/plugins/cards/CHANGELOG.md)

### @howaboua/pi-roam-chatgpt-sites — [0.1.0]

- **First release.** Build and publish ChatGPT Sites from a local Git project.

  - Open a site's source, save versions and deploy. You choose who can see it.
  - List your sites and check their analytics.

[Full changelog](./roam/plugins/chatgpt-sites/CHANGELOG.md)

### @howaboua/pi-roam-codex-audiogen — [0.1.0]

- **First release.** Generate, extend, and audition 48 kHz stereo audio in Pi Roam using your ChatGPT Codex sign-in.

  - Generate sound effects, ambience, instrumental music, and scripted speech without using Codex model quota.
  - Search and audition VoiceCaster voices, save custom voices with your confirmation, and reopen or extend saved clips from their `.dat` files.
  - Extensions stitch automatically with the matching base WAV while keeping the raw extension clip and continuation latents.
  - Manage the tool from **Codex Audiogen** in Settings, with saved file chips in the transcript and direct model listening on GPT-6.3 Astra.

[Full changelog](./roam/plugins/codex-audiogen/CHANGELOG.md)

### @howaboua/pi-roam-codex-conversion — [0.1.2]

**BREAKING**

- Needs Pi Roam 1.12 or newer. Update Roam first.

**FEATURES**

- The Back button on the Plugins page is now just an arrow.

**FIXES**

- On Windows machines, shell commands now find Git Bash without you having to specify its path. Thanks to @PurpleMyst.

[Full changelog](./roam/plugins/codex-conversion/CHANGELOG.md)

### @howaboua/pi-roam-codex-imagegen — [0.1.0]

- **First release.** Generate and edit images with your ChatGPT subscription or an OpenAI API key.

  - Edit images from the conversation, your project or an earlier result.
  - Transparent images, GIFs and SVGs with an API key.
  - Results open in the session, where you can zoom, download or mention them.

[Full changelog](./roam/plugins/codex-imagegen/CHANGELOG.md)

### @howaboua/pi-roam-codex-provider — [0.1.1]

**BREAKING**

- The settings page has fewer tabs. Speed, Models and Diagnostics are now part of **Settings**. Your choices stay as they were.
- Settings for models from your other providers, such as your own proxy, are only in their own entry in Settings now. New installs call it **Codex for other providers**. Yours keeps its name, and you can rename it.

**FEATURES**

- "Direct" is now called **API**, because that's what it is. An account you already have keeps its name until you rename it.
- **Usage** shows your limits as soon as you open it.

**FIXES**

- API accounts no longer show an empty Speed tab, or a Usage tab that had nothing to show.

[Full changelog](./roam/plugins/codex-provider/CHANGELOG.md)

### @howaboua/pi-roam-codex-web-run — [0.1.0]

- **First release.** Web search through Codex, for any model.

  - Search the web and images, open pages, follow links and find text in them, with sources you can check.

[Full changelog](./roam/plugins/codex-web-run/CHANGELOG.md)

### @howaboua/pi-roam-disca — [0.1.2]

**BREAKING**

- Needs Pi Roam 1.12 or newer. Update Roam first.

**FIXES**

- Discord reply chains now make clear which message each reply refers to.
- A second, empty set of Disca settings in its chat no longer takes a connected agent offline.
- A video that's too large to download reaches the agent as a still picture, and it's told when a file couldn't be loaded.
- Deleting the agent's chat no longer leaves Roam holding on to it.

[Full changelog](./roam/plugins/disca/CHANGELOG.md)

### @howaboua/pi-roam-github-watch — [0.1.0]

- **First release.** Ask the agent to keep an eye on a pull request, an issue or an Actions run.

  - It wakes up when there's something to do: new feedback, new commits or a finished run.
  - See, pause and cancel watches in the Watch pane. They survive a restart.

[Full changelog](./roam/plugins/github-watch/CHANGELOG.md)

### @howaboua/pi-roam-google-interactions-provider-beta — [0.1.0]

- **First release.** Gemini through Google's Interactions API, with a Google AI Studio key or, on servers set up for it, a Google AI Ultra sign-in.

  - Gemini gets new instructions mid-conversation without losing its prompt cache.
  - It looks at your original images, recordings and videos, up to 16 MiB each.
  - Check your Ultra allowance in the settings.

[Full changelog](./roam/plugins/google-interactions-provider-beta/CHANGELOG.md)

### @howaboua/pi-roam-grok-tools — [0.1.0]

- **First release.** Web search, page browsing and image generation that Grok runs itself, with your Grok subscription.

[Full changelog](./roam/plugins/grok-tools/CHANGELOG.md)

### @howaboua/pi-roam-guardian — [0.1.0]

- **First release.** Rules for what an agent may do on its own.

  - Block a command or tool, have the agent ask you first, or let a model check the call.
  - There are no rules until you add one.

[Full changelog](./roam/plugins/guardian/CHANGELOG.md)

### @howaboua/pi-roam-guests — [0.1.0]

- **First release.** ChatGPT Dot, Grok Bots and other agents from outside sit in your Roam chats, with a name and a face.

  - Tag one with `@`. It's woken where it lives, reads what it missed and answers in the chat under its own name.
  - It reads along until you press **✕**, and hears each thing once. A message and its answer make one wake.
  - Guests, bots and Pi can call each other into a chat.
  - A guest can start chats, look through the ones it has access to and answer questions that wait in your Inbox.
  - Under the message box you see who reads along, who was called and who can't be reached.
  - Switch off talking with other agents or answering for you. Off is off.
  - Several Grok Bots of one account can share a key.
  - Works on its own, or through Agent Bridge if you run it.
  - Thanks to @PurpleMyst, who brought ChatGPT into Roam first.

[Full changelog](./roam/plugins/guests/CHANGELOG.md)

### @howaboua/pi-roam-live-voice — [0.2.0]

**BREAKING**

- Needs Pi Roam 1.12 or newer. Update Roam first.

**FEATURES**

- Call a bot and you talk to the bot itself, not to an assistant that passes things on. Every bot has its own voice. Needs the Bots plugin.
- Other plugins can say who answers calls in a chat and place a call from a button of their own.

[Full changelog](./roam/plugins/live-voice/CHANGELOG.md)

### @howaboua/pi-roam-mcp — [0.2.0]

**BREAKING**

- Needs Pi Roam 1.12 or newer. Update Roam first.

**FEATURES**

- Sign in to services that only accept apps you registered yourself, such as Slack. Pi asks for the app's Client ID when it's needed, or pick **Use your own app** under **Sign in**. For Slack, Pi opens the page for a new app with everything filled in.

[Full changelog](./roam/plugins/mcp/CHANGELOG.md)

### @howaboua/pi-roam-reactions — [0.1.0]

- **First release.** React to a reply with an emoji instead of typing "ok, push it".

  - The agent gets your reaction with your next message, or right away for reactions you set up that way.
  - Choose the icons, their meaning and shortcuts yourself.

[Full changelog](./roam/plugins/reactions/CHANGELOG.md)

### @howaboua/pi-roam-routines — [0.1.0]

- **First release.** Your agent watches things and does regular work on a schedule, and you only hear about it when there is something to hear.

  - Ask in your own words, such as "check Hacker News every hour and tell me when somebody mentions Pi Roam". The agent writes a small script, and checks that find nothing use no model.
  - "Tell me when Pi 1.12 is out" finishes by itself once it has told you. "Remind me in 10 minutes" works too.
  - Give it words instead, or both: a script checks, and the agent only starts when it finds something. It works aside and posts the answer in your chat.
  - The agent can suggest routines. They wait in your Inbox and start when you say yes.
  - **+ → Routines** shows what each routine said last and when it runs next, for one chat or all of them. Pause, run or delete it there.
  - A routine that fails twice in a row pauses and the agent is told, so a broken one never just goes quiet.

[Full changelog](./roam/plugins/routines/CHANGELOG.md)

### @howaboua/pi-roam-subdir-agents — [0.1.0]

- **First release.** The agent gets a folder's `AGENTS.md` when it starts working there, not all of them up front.

  - Each file arrives once, and again when you change it.

[Full changelog](./roam/plugins/subdir-agents/CHANGELOG.md)

### @howaboua/pi-roam-suggestions — [0.1.0]

- **First release.** A draft of your next message, ready when the agent is done.

  - Click it or press the right arrow to use it. It's never sent by itself.
  - Starts on and counts towards your model usage. Turn it off or pick another model in Settings.

[Full changelog](./roam/plugins/suggestions/CHANGELOG.md)

### @howaboua/pi-skill-chrome-cdp — 0.0.7

**BREAKING**

- If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.

[Full changelog](./skills/chrome-cdp/CHANGELOG.md)

### @howaboua/pi-skill-code — 0.0.7

**BREAKING**

- If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.

[Full changelog](./skills/code/CHANGELOG.md)

### @howaboua/pi-skill-foundations — 0.1.1

**FEATURES**

- `writing` can check a finished draft for stock AI phrases and show you which line each one is on. It needs `uv`. Without it, the rest of the skill works as before.

[Full changelog](./skills/foundations/CHANGELOG.md)

### @howaboua/pi-skill-harness-and-agent-engineering — 0.0.12

**BREAKING**

- If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.

**FEATURES**

- `pi-roam-management` finds where a Pi Roam setting applies and which tools and instructions reach a session.

[Full changelog](./skills/harness-and-agent-engineering/CHANGELOG.md)

### @howaboua/pi-skill-omarchy-help — 0.0.7

**BREAKING**

- If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.

[Full changelog](./skills/omarchy-help/CHANGELOG.md)

