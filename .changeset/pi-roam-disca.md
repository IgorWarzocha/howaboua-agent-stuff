---
"@howaboua/pi-roam-disca": patch
---

**BREAKING**

- New dreams are Roam documents. Anyone with access to the chat can read them in Vault. Turn off **Dreams** to stop creating them. Existing files stay on disk.

**FEATURES**

- Start Disca in a chat without a working folder. Existing connections keep their delivery records in place.
- Disca can attach images and audio from Roam to a Discord message without saving a local copy.
- In a DM, the verified owner can ask Disca to post a plain message to a specific allowed server channel or public thread without a second confirmation.

- With Feed installed, Disca can respond to mentions, replies and quotes.
- Disca can send a separate Discord follow-up from its main Roam chat, including after a Feed mention. It must choose a destination.

- Call Disca with Live Voice.
- Disca now keeps its identity, working rules, members, curious notes, emoji guide and wake words as Roam Pages, with owner-locked **Hard rules** in Settings that take effect on the next turn. Existing setups keep reading local files until you import them non-destructively from Settings.
- In Roam, Disca can inspect its non-secret settings and adjust safe options (such as time zone, naps, dreams, thread limits and wake cadence) through `disca_setup`.
- Sharing a Disca chat or project now warns that anyone with access can read its Discord messages and pages.
- With Guardian installed, Disca exposes readable summaries and semantic rule presets (`discord.send`, `discord.control`).
- Disca and Bots can share a profile and pages in the same chat. If two pages differ, choose which one to use without deleting either copy.
- New setups keep starter skills in Roam documents. With Comms installed, you get one set of notes and rollover reminders.
- Discord tools load their full arguments on demand to cut per-turn prompt overhead.

**CHANGES**

- Disca settings show the bot, queue and recovery controls first. Expand a section to change rooms, routines, rules, limits or the Discord connection.

- New Discas no longer start with a skill about writing skills, and don’t see the one Better Skills brings.
- Discord replies now show which message each person answered without repeating the same parent in a batch.
- When Disca wakes, it gets the title and document link for each new dream once. It can read the dream and bring it up when it fits the conversation.

**FIXES**

- If Discord disconnects just before Disca sends a saved reply, Disca now sends it on reconnect instead of leaving the queue stuck.

- An unanswered model turn no longer blocks later Discord messages. Disca keeps the messages in the chat and counts missed turns in settings. Unconfirmed sends still wait for review.

- Unlinked Disca settings now link to existing bots in the project. Each bot keeps its own settings.

- Subagents no longer take on Disca’s identity or search the parent conversation through recall. Hard rules still apply.

- Disca no longer assumes it can open every public link with a web tool.
- Disca can follow Discord replies even when it already saw the original message. Screenshots and other files stay with the message they came from.
- When you reply on Discord, Disca can read the message you replied to instead of just the first 160 characters.
- When a guest or a bot talks to Disca in Roam, the answer stays in Roam instead of landing in your Discord channel.
- Guests and bots know Disca by name and can call it that way.
- When a Disca session is also a Bot, Feed now merges them as one actor without overwriting the bot’s profile or bypassing its wake rules.
- Disca now loads on Windows. Thanks @tr0j4ndev.
