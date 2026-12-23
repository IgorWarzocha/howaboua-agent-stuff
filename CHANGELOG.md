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

### @howaboua/pi-extensions — 0.0.122

**BREAKING**

- **@howaboua/pi-cache-hit-predictor**: No longer in this bundle. Install it with `pi install npm:@howaboua/pi-cache-hit-predictor` to keep it.
- **@howaboua/pi-agent-comms**:
  - Notes and Board are now on if you never set them. The agent keeps notes, and `/compact` starts a fresh window from them instead of writing a summary. Turn either off in `/notes` or `/board`.
  - With Notes on, the agent also starts fresh when a task is done and after two hours without you, and shares notes with its subagents. Each has its own switch in `/notes`.
- **@howaboua/pi-live-voice**:
  - Codex Live and GPT Live (API) send your request straight to Pi. The task model and task reasoning settings are gone.
  - Saying goodbye no longer ends those calls. Use Stop. Realtime (API) still hangs up when you say so.
  - GPT Live (API) has its own voice settings and starts with Gleam and Meridian. The voices you chose for Realtime stay with Realtime.
  - Grok calls now follow `REALTIME-SYSTEM-PROMPT.md`, like OpenAI and Gemini. `GROK-REALTIME-SYSTEM-PROMPT.md` still adds Grok-only instructions.
  - The voice assistant now talks about “your agent” instead of Pi. If you changed `REALTIME-SYSTEM-PROMPT.md`, see schema 6 in its changelog.
- **@howaboua/pi-suggestions**: Suggestions are now on if you never set them, and count towards your model usage. Turn them off in `/suggestions`.

**FEATURES**

- **@howaboua/pi-agent-comms**:
  - `/notes recommended` shows what differs from the recommended Notes and Board settings and applies it if you agree.
  - In a Board swarm, participants can wake an idle teammate by naming them in a reply to the task thread. Subscriptions alone never start a turn.
  - The reminder to save notes repeats, for example at 128k, 256k and 384k tokens, instead of appearing once.
  - Other extensions can switch the models behind your roles without touching `model-roles.json`. `/roles` shows the active mode.
  - Agent Comms is now part of `@howaboua/pi-extensions` and `@howaboua/pi-stuff`. If you also installed it on its own, only one copy runs.
- **@howaboua/pi-better-skills-tool**: Add a skill and the agent can read it on its next turn, without reloading Pi.
- **@howaboua/pi-github-watch**:
  - Updates reach the agent at its next step instead of after the current turn.
  - Watch repositories on your own GitHub host with `GH_HOST`.
- **@howaboua/pi-gpt-switcher**: `/astra` starts with a 272k context window instead of 256k. If you already have a `pi-gpt-switcher.json`, it keeps your value.
- **@howaboua/pi-live-voice**:
  - GPT Live (API) uses 1.2 and has 38 voices. **Speech eagerness** gives you more time to finish speaking, or quicker replies.
  - Codex Live uses GPT-Live 1.2 through your Codex login, with 26 voices. Your voice settings stay in place.
  - **Live handoff audio** sends Astra your latest spoken turn with the transcript when a call hands Pi a task. Clips last up to five minutes and follow your recording retention. Off at first.
  - Gemini uses `gemini-live-1` for calls and `gemini-transcribe-live-1` for dictation.
  - **Smart dictation** cleans up and formats new recordings. **Custom vocabulary** helps Gemini with names and phrases, one per line in `pi-live-voice-vocabulary.txt` in the Pi agent directory. Both are off at first.
  - OpenAI calls tell you when a context refresh is done, so you don’t have to say hello again.
- **@howaboua/pi-reactions**: On new installs, **Push** and **Verify** start a turn when Pi is idle. Reactions you already have in `reactions.json` stay as they are.
- **@howaboua/pi-shepherdr**:
  - `/swarm <task>` has workers coordinate in one Board thread, where they can wake each other by name. It needs Agent Comms with Board on. `/swarm stop` ends it.
  - `/swarm` without a task opens the board: read along, filter by member, message a worker or look at its terminal in the Herdr app.
  - `/mode` switches the models of the session, the defaults, the profiles and your Agent Comms roles together. Define modes in `~/.pi/agent/shepherdr/modes.json`.
  - Agents can read their own terminal and queue one slash command for the end of the turn.
  - New installs get fuller `explorer`, `general` and `reviewer` profiles on GPT-6.3 Astra. Profiles you already have stay as they are.
- **@howaboua/pi-subdir-agents**:
  - Subdir Agents is now part of `@howaboua/pi-extensions` and `@howaboua/pi-stuff`. If you also installed it on its own, only one copy runs.
  - Reading a nested `AGENTS.md` also loads the ones in the folders above it.
- **@howaboua/pi-suggestions**: Suggestions use the current chat model until you choose another. It sees the whole chat and rereads it from the provider’s prompt cache. On Codex this needs Pi Codex Provider.

**FIXES**

- **@howaboua/pi-agent-comms**:
  - After a rollover, later instruction changes stay in the conversation instead of rewriting the opening prompt.
  - Agents share findings in the thread they belong to and keep direct messages for assignments and urgent things.
  - Sharing and history errors say what to do next.
- **@howaboua/pi-ask**:
  - Blank questions and duplicate choices are refused instead of silently dropped.
  - The agent knows better when to wait for you and how to hand you a step.
- **@howaboua/pi-better-skills-tool**: Better Skills runs once when both a bundle and its own install load it.
- **@howaboua/pi-github-watch**:
  - Edits to the Codex bot’s running review summary no longer alert the agent.
  - Rate limits and GitHub errors are retried after 1, 2, 4 and 8 minutes. Resuming a paused watch checks right away.
  - A watch pauses instead of asking for the same page forever.
- **@howaboua/pi-live-voice**:
  - `/live-voice server` works again when Pi is installed globally through npm.
  - An empty request from Codex Live no longer ends the call. The voice assistant asks you to repeat it.
- **@howaboua/pi-shepherdr**:
  - Orchestration guidance comes back after a Notes rollover even when Shepherdr loads first.
  - Errors say when to ask you for help instead of telling the agent to reload.
- **@howaboua/pi-subdir-agents**:
  - Files Pi already loaded aren’t sent again, also through symlinks.
  - Shell comments, option values and redirected output are no longer mistaken for paths.
- **@howaboua/pi-suggestions**: Codex drafts run in their own thread, so they don’t disturb the chat.

[Full changelog](./pi/bundles/extensions/CHANGELOG.md)

### @howaboua/pi-skills — 0.0.32

**BREAKING**

- **@howaboua/pi-skill-chrome-cdp**: If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.
- **@howaboua/pi-skill-code**: If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.
- **@howaboua/pi-skill-foundations**: If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.
- **@howaboua/pi-skill-harness-and-agent-engineering**: If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.

**FEATURES**

- **@howaboua/pi-skill-foundations**: `learn` tightens a skill, prompt or instruction in place after the same snag keeps coming back.
- **@howaboua/pi-skill-harness-and-agent-engineering**: `pi-roam-management` finds where a Pi Roam setting applies and which tools and instructions reach a session.

[Full changelog](./pi/bundles/skills/CHANGELOG.md)

### @howaboua/pi-stuff — 0.0.130

**BREAKING**

- **@howaboua/pi-cache-hit-predictor**: No longer in this bundle. Install it with `pi install npm:@howaboua/pi-cache-hit-predictor` to keep it.
- **@howaboua/pi-agent-comms**:
  - Notes and Board are now on if you never set them. The agent keeps notes, and `/compact` starts a fresh window from them instead of writing a summary. Turn either off in `/notes` or `/board`.
  - With Notes on, the agent also starts fresh when a task is done and after two hours without you, and shares notes with its subagents. Each has its own switch in `/notes`.
- **@howaboua/pi-live-voice**:
  - Codex Live and GPT Live (API) send your request straight to Pi. The task model and task reasoning settings are gone.
  - Saying goodbye no longer ends those calls. Use Stop. Realtime (API) still hangs up when you say so.
  - GPT Live (API) has its own voice settings and starts with Gleam and Meridian. The voices you chose for Realtime stay with Realtime.
  - Grok calls now follow `REALTIME-SYSTEM-PROMPT.md`, like OpenAI and Gemini. `GROK-REALTIME-SYSTEM-PROMPT.md` still adds Grok-only instructions.
  - The voice assistant now talks about “your agent” instead of Pi. If you changed `REALTIME-SYSTEM-PROMPT.md`, see schema 6 in its changelog.
- **@howaboua/pi-suggestions**: Suggestions are now on if you never set them, and count towards your model usage. Turn them off in `/suggestions`.
- **@howaboua/pi-skill-chrome-cdp**: If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.
- **@howaboua/pi-skill-code**: If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.
- **@howaboua/pi-skill-foundations**: If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.
- **@howaboua/pi-skill-harness-and-agent-engineering**: If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.

**FEATURES**

- **@howaboua/pi-agent-comms**:
  - `/notes recommended` shows what differs from the recommended Notes and Board settings and applies it if you agree.
  - In a Board swarm, participants can wake an idle teammate by naming them in a reply to the task thread. Subscriptions alone never start a turn.
  - The reminder to save notes repeats, for example at 128k, 256k and 384k tokens, instead of appearing once.
  - Other extensions can switch the models behind your roles without touching `model-roles.json`. `/roles` shows the active mode.
  - Agent Comms is now part of `@howaboua/pi-extensions` and `@howaboua/pi-stuff`. If you also installed it on its own, only one copy runs.
- **@howaboua/pi-better-skills-tool**: Add a skill and the agent can read it on its next turn, without reloading Pi.
- **@howaboua/pi-github-watch**:
  - Updates reach the agent at its next step instead of after the current turn.
  - Watch repositories on your own GitHub host with `GH_HOST`.
- **@howaboua/pi-gpt-switcher**: `/astra` starts with a 272k context window instead of 256k. If you already have a `pi-gpt-switcher.json`, it keeps your value.
- **@howaboua/pi-live-voice**:
  - GPT Live (API) uses 1.2 and has 38 voices. **Speech eagerness** gives you more time to finish speaking, or quicker replies.
  - Codex Live uses GPT-Live 1.2 through your Codex login, with 26 voices. Your voice settings stay in place.
  - **Live handoff audio** sends Astra your latest spoken turn with the transcript when a call hands Pi a task. Clips last up to five minutes and follow your recording retention. Off at first.
  - Gemini uses `gemini-live-1` for calls and `gemini-transcribe-live-1` for dictation.
  - **Smart dictation** cleans up and formats new recordings. **Custom vocabulary** helps Gemini with names and phrases, one per line in `pi-live-voice-vocabulary.txt` in the Pi agent directory. Both are off at first.
  - OpenAI calls tell you when a context refresh is done, so you don’t have to say hello again.
- **@howaboua/pi-reactions**: On new installs, **Push** and **Verify** start a turn when Pi is idle. Reactions you already have in `reactions.json` stay as they are.
- **@howaboua/pi-shepherdr**:
  - `/swarm <task>` has workers coordinate in one Board thread, where they can wake each other by name. It needs Agent Comms with Board on. `/swarm stop` ends it.
  - `/swarm` without a task opens the board: read along, filter by member, message a worker or look at its terminal in the Herdr app.
  - `/mode` switches the models of the session, the defaults, the profiles and your Agent Comms roles together. Define modes in `~/.pi/agent/shepherdr/modes.json`.
  - Agents can read their own terminal and queue one slash command for the end of the turn.
  - New installs get fuller `explorer`, `general` and `reviewer` profiles on GPT-6.3 Astra. Profiles you already have stay as they are.
- **@howaboua/pi-subdir-agents**:
  - Subdir Agents is now part of `@howaboua/pi-extensions` and `@howaboua/pi-stuff`. If you also installed it on its own, only one copy runs.
  - Reading a nested `AGENTS.md` also loads the ones in the folders above it.
- **@howaboua/pi-suggestions**: Suggestions use the current chat model until you choose another. It sees the whole chat and rereads it from the provider’s prompt cache. On Codex this needs Pi Codex Provider.
- **@howaboua/pi-skill-foundations**: `learn` tightens a skill, prompt or instruction in place after the same snag keeps coming back.
- **@howaboua/pi-skill-harness-and-agent-engineering**: `pi-roam-management` finds where a Pi Roam setting applies and which tools and instructions reach a session.

**FIXES**

- **@howaboua/pi-agent-comms**:
  - After a rollover, later instruction changes stay in the conversation instead of rewriting the opening prompt.
  - Agents share findings in the thread they belong to and keep direct messages for assignments and urgent things.
  - Sharing and history errors say what to do next.
- **@howaboua/pi-ask**:
  - Blank questions and duplicate choices are refused instead of silently dropped.
  - The agent knows better when to wait for you and how to hand you a step.
- **@howaboua/pi-better-skills-tool**: Better Skills runs once when both a bundle and its own install load it.
- **@howaboua/pi-github-watch**:
  - Edits to the Codex bot’s running review summary no longer alert the agent.
  - Rate limits and GitHub errors are retried after 1, 2, 4 and 8 minutes. Resuming a paused watch checks right away.
  - A watch pauses instead of asking for the same page forever.
- **@howaboua/pi-live-voice**:
  - `/live-voice server` works again when Pi is installed globally through npm.
  - An empty request from Codex Live no longer ends the call. The voice assistant asks you to repeat it.
- **@howaboua/pi-shepherdr**:
  - Orchestration guidance comes back after a Notes rollover even when Shepherdr loads first.
  - Errors say when to ask you for help instead of telling the agent to reload.
- **@howaboua/pi-subdir-agents**:
  - Files Pi already loaded aren’t sent again, also through symlinks.
  - Shell comments, option values and redirected output are no longer mistaken for paths.
- **@howaboua/pi-suggestions**: Codex drafts run in their own thread, so they don’t disturb the chat.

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

### @howaboua/pi-browser — 0.0.21

**BREAKING**

- Saved code that reads `open` or `find` results needs a change. `content` is now text with the element numbers in it, and `elements` is gone.

**FEATURES**

- The agent sees and uses embedded frames, such as card forms and logins.
- After a click or keystroke the agent is told what changed, so it rarely has to read the page again. Pages take a third to a half of the text they did.
- Hover, scroll, upload files, go back, forward or reload, and wait for something to go away.
- “Are you sure?” dialogs no longer freeze the tab. They’re dismissed and reported, unless the agent means to accept.
- Open a blank tab with `about:blank`.

**FIXES**

- Element numbers stay the same until the element leaves the page.
- Styled checkboxes work, pages open even if an image never loads, and element screenshots on scrolled pages show the right area.
- The mouse button is released if you interrupt a click.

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

### @howaboua/pi-codex-conversion — 6.0.0

**BREAKING**

- TS Notebook, Psychoscript Notebook, Psychoscript Code, VM Code and Code are gone as modes. Whichever you picked, you’re moved to the one that’s left: Psychoscript cells, with **PCC Notebook** on. On Node.js 22 or 23 you get VM Code, without the notebook.
- Your old notebooks, profiles and pins are no longer loaded, and the `notebook` tool is gone. The files stay on disk. Run `/notebook convert` in a project to have the agent move the useful parts.
- Cells can’t import npm packages, use Node APIs or check types, as TS Notebook could. The agent uses its tools for that.
- The normal system prompt is gone and so is the **Compact system prompt** setting. Everyone gets the compact one. Your own system prompt stays.
- Auto reasoning and a time reminder every 60 minutes are now on if you never set them. Turn them off in `/pcc`.
- `view_media` replaces `view_image` and `read_audio`. Prompts, skills or permission rules that name the old tools need the new name.
- Custom `apply_patch` and `view_image` programs in `tools.customRustBinariesDir` are no longer used. `exec_bridge` still is.

**FEATURES**

- **PCC Notebook** shares ready-made scripts and values between you and the agent in `.pi/notebook.ts`. Every chat in the project can run them by name, and `store()` keeps values for the whole project. Edit it with `/notebook`. It needs Node.js 24+ or Bun 1.4+.
- `/pcc recommended` shows what differs from the recommended settings and applies it if you agree.
- Collapsed results show up to five rows of output.
- Syntax errors in a cell show the line, the column and the character.
- `apply_patch` accepts numbered hunk headers such as `@@ -5,6 +5,7 @@`.
- `view_media` opens images, audio and video. Any model that sees images can watch a video as frames with their times, get an overview of a long one and zoom in on a moment.
- Hearing and real video come with our providers. GPT-6.3 Astra through Pi Codex Provider hears audio and the sound of a video. Gemini 4 through Pi Google Interactions gets the original file.
- Video, HEIC photos and most audio need `ffmpeg`. Without it, the agent tells you and offers to install it.
- Images and `apply_patch` no longer need bundled programs, which makes the package much smaller.

**FIXES**

- Chats no longer stop with “Grammar tool call "exec" requires argument "code" to be a string”, including ones already stuck on it.
- Cells run when a model names the source `input` or sends it without JSON.
- Pressing Esc during a tool call in VM Code keeps variables and functions when the cell can stop cleanly. Values saved with `store()` always survive.
- Collapsed results fit the terminal width without blank rows between lines.
- Gemini’s media labels no longer appear twice.
- Pi Codex Conversion reads the current Notes window even when it loads before Agent Comms.
- Too much media in one cell is refused with a clear message. The limits are 4.5 MiB per image, 32 MiB of images per cell and 62 MiB of audio.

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

### @howaboua/pi-codex-provider — 0.1.5

**BREAKING**

- Reset credits that are about to expire are now redeemed for you, 15 minutes before they expire, while Pi is open. This happens even if you have quota left. Turn it off or change the time in `/openai-codex`.
- Intelligent prewarming is now on if you never set it.
- Codex V2 compaction keeps 16k tokens of your own messages instead of 64k if you never chose an amount.

**FEATURES**

- A system job can redeem expiring credits when Pi is closed.
- `/openai-codex recommended` shows what differs from the recommended settings and applies it if you agree.
- Suggestions can draft your next message from the Codex request that’s already in the prompt cache.
- `/persistent` from another model switches the session to GPT-6.3 Astra. While it’s on, `/mode` and fresh context windows keep the session on Astra.

**FIXES**

- GPT-6.3 Astra no longer loses `bash`, `read` and its other tools when something adds a tool mid-session, such as turning on Persistent mode. Thanks to @tmustier for finding the cause and the fix.
- Codex stops waiting after 30 seconds without progress on a tool call. The interrupted call is never repeated.
- Codex uses the current Notes window even when the provider loads before Agent Comms.
- Notes no longer take up space reserved for your own messages during V2 compaction.
- Branch summaries no longer send your recordings to Astra again.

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

### @howaboua/pi-live-voice — 0.1.5

**BREAKING**

- Codex Live and GPT Live (API) send your request straight to Pi. The task model and task reasoning settings are gone.
- Saying goodbye no longer ends those calls. Use Stop. Realtime (API) still hangs up when you say so.
- GPT Live (API) has its own voice settings and starts with Gleam and Meridian. The voices you chose for Realtime stay with Realtime.
- Grok calls now follow `REALTIME-SYSTEM-PROMPT.md`, like OpenAI and Gemini. `GROK-REALTIME-SYSTEM-PROMPT.md` still adds Grok-only instructions.
- The voice assistant now talks about “your agent” instead of Pi. If you changed `REALTIME-SYSTEM-PROMPT.md`, see schema 6 in its changelog.

**FEATURES**

- GPT Live (API) uses 1.2 and has 38 voices. **Speech eagerness** gives you more time to finish speaking, or quicker replies.
- Codex Live uses GPT-Live 1.2 through your Codex login, with 26 voices. Your voice settings stay in place.
- **Live handoff audio** sends Astra your latest spoken turn with the transcript when a call hands Pi a task. Clips last up to five minutes and follow your recording retention. Off at first.
- Gemini uses `gemini-live-1` for calls and `gemini-transcribe-live-1` for dictation.
- **Smart dictation** cleans up and formats new recordings. **Custom vocabulary** helps Gemini with names and phrases, one per line in `pi-live-voice-vocabulary.txt` in the Pi agent directory. Both are off at first.
- OpenAI calls tell you when a context refresh is done, so you don’t have to say hello again.

**FIXES**

- `/live-voice server` works again when Pi is installed globally through npm.
- An empty request from Codex Live no longer ends the call. The voice assistant asks you to repeat it.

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

### @howaboua/pi-roam-browser — [0.1.0]

- **First release.** Browse together with your agents.

  - A Browser pane opens beside the chat when an agent starts browsing. You see its cursor and what it's doing.
  - Agents have their own browser that stays signed in, plus private tabs. They use yours only when you ask or a login is needed, and you can turn that off.
  - Take over a tab whenever you like. When an agent gets stuck on a login or a captcha, it asks, you do it, and it carries on.
  - Works with a browser on any machine in the session.

[Full changelog](./roam/plugins/browser/CHANGELOG.md)

### @howaboua/pi-roam-chatgpt-sites — [0.1.0]

- **First release.** Build and publish ChatGPT Sites from a local Git project.

  - Open a site's source, save versions and deploy. You choose who can see it.
  - List your sites and check their analytics.

[Full changelog](./roam/plugins/chatgpt-sites/CHANGELOG.md)

### @howaboua/pi-roam-codex-conversion — [0.1.0]

- **First release.** Gives every model Codex's way of working.

  - The agent works through short TypeScript cells that call its tools and keep their variables, so ten steps can be one.
  - PCC Notebook keeps scripts and values for a project in `.pi/notebook.ts`. You and the agent share them in every chat.
  - It edits with patches, runs background and interactive commands, and looks at images, audio and video.
  - It can think harder when a task turns out to be hard. Choose **Persistent** to have it keep going until the goal is done.
  - Short instructions, to leave more room for your work.

[Full changelog](./roam/plugins/codex-conversion/CHANGELOG.md)

### @howaboua/pi-roam-codex-imagegen — [0.1.0]

- **First release.** Generate and edit images with your ChatGPT subscription or an OpenAI API key.

  - Edit images from the conversation, your project or an earlier result.
  - Transparent images, GIFs and SVGs with an API key.
  - Results open in the session, where you can zoom, download or mention them.

[Full changelog](./roam/plugins/codex-imagegen/CHANGELOG.md)

### @howaboua/pi-roam-codex-provider — [0.1.0]

- **First release.** OpenAI models with the things Codex does and most clients don't.

  - Use the ChatGPT or OpenAI sign-in you already have in Roam, or an API key. Codex features can also be turned on for models from your own proxy.
  - Pick a speed per model, set how wordy answers are and keep the prompt cache warm while you're away.
  - Compact long chats into an encrypted Codex checkpoint, a readable summary or both.
  - See what's left of your limits under the message box. Reset credits that are about to expire are used for you. You can turn that off.
  - Persistent mode for GPT-6.3 Astra, which can also hear your recordings.

[Full changelog](./roam/plugins/codex-provider/CHANGELOG.md)

### @howaboua/pi-roam-codex-web-run — [0.1.0]

- **First release.** Web search through Codex, for any model.

  - Search the web and images, open pages, follow links and find text in them, with sources you can check.

[Full changelog](./roam/plugins/codex-web-run/CHANGELOG.md)

### @howaboua/pi-roam-disca — [0.1.0]

- **First release.** Turn a Roam session into a regular on your Discord server, with its own name, character and memory.

  - Tell it to set itself up as a Discord bot and it walks you through the rest.
  - Every channel and direct message lands in one conversation. Threads branch off it, share its memory and report back.
  - It replies, reacts, posts files, buttons, menus, forms, polls and cards, and opens threads.
  - When it's quiet for long, it writes a journal, dreams once and wakes up fresh.
  - Bring an existing bot along, or share one with Agent Bridge.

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

### @howaboua/pi-roam-live-voice — [0.1.0]

- **First release.** Talk to your agent, or dictate a message.

  - Calls and dictation with OpenAI, Grok or Gemini. The call stays with you wherever you go in Roam, on your phone too.
  - Ask for work and hear the answer. The voice tells you when a subagent finishes and can pass you to another session.
  - What was said shows up in the conversation, and later calls remember it.
  - Other plugins can give the voice assistant tools of their own.

[Full changelog](./roam/plugins/live-voice/CHANGELOG.md)

### @howaboua/pi-roam-mcp — [0.1.0]

- **First release.** MCP servers that do what the current protocol allows. It replaces Roam's own MCP plugin.

  - Servers can ask you questions, run long jobs in the background, wake the agent when something happens, publish skills you approve and show apps in the conversation.
  - Add servers in Settings, or use the `mcp.json` files on the machine a session works on, also over SSH.
  - API keys are kept encrypted and only sent to the server they belong to.
  - Turn `pi.mcp` off after installing.

[Full changelog](./roam/plugins/mcp/CHANGELOG.md)

### @howaboua/pi-roam-reactions — [0.1.0]

- **First release.** React to a reply with an emoji instead of typing "ok, push it".

  - The agent gets your reaction with your next message, or right away for reactions you set up that way.
  - Choose the icons, their meaning and shortcuts yourself.

[Full changelog](./roam/plugins/reactions/CHANGELOG.md)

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

### @howaboua/pi-skill-foundations — 0.1.0

**BREAKING**

- If you link these skills by hand, the paths changed from `<package>/skills/<skill>/SKILL.md` to `<package>/<skill>/SKILL.md`. Relink them. Skills installed through Pi are found by themselves.

**FEATURES**

- `learn` tightens a skill, prompt or instruction in place after the same snag keeps coming back.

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

