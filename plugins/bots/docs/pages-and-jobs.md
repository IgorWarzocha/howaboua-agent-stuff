# Bot pages and jobs

Each bot lives in its own Roam session with persistent Markdown documents, background jobs, and quiet-time rest cycles.

## Active threads

Select the number on a bot’s picture to see its active threads and open one. Only threads you can access count. The badge disappears when none are active.

Roam remembers threads the bot starts. When the bot sends work to an existing thread, even one that predates tracking, it counts until it goes idle. After a restart, the bot needs to send work to that thread again for it to count unless Roam already recorded the bot as its creator.

## Pages

When a chat becomes a bot, five Markdown documents (`pi.markdown-documents`) are created in its home session:

- **Me**: identity and tone, read at every fresh start.
- **Working Rules**: operating habits refined by people and the bot together, subordinate to Hard Rules.
- **People**: who people are and how they like to work.
- **Decisions**: settled choices recorded newest first.
- **Curious**: open threads the bot may explore when `may.curious` is on and nobody is using the project.

People with write access to a bot's session can read, edit, or comment on its pages, and can tag the bot with `@name` in shared chats.

## Jobs

When a fresh context window opens in the bot’s home chat, the bot sees its open jobs, their IDs, titles, states and any scheduled wake times. This list is a snapshot. It doesn’t wake the bot or restart waiting jobs.

Longer tasks are tracked as jobs (`working`, `sleeping`, `waiting`, `done`, `failed`). A `working` job runs turn after turn until the bot updates its state; `waiting` raises a question in the Inbox; `sleeping` resumes at the scheduled time.

Self-initiated jobs (`own`) pause automatically while people are active in the project and resume once everyone has left.

## Rest and fresh starts

After quiet periods or when a conversation window crosses `freshAt` tokens, the bot tidies its pages, writes a short handoff note with `stay_quiet`, and starts a fresh context window carrying only its note, pages, skills, and open jobs.
