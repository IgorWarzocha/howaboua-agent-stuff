# Disca

Turn a Roam session into a regular on your Discord server. It has a name and a character you write together, talks in channels and direct messages, joins in when something catches its ear and remembers people from one week to the next.

Everything happens in **one session**. Every channel and direct message lands in the same conversation, so a joke from this morning still works tonight. Threads branch off it and share its memory. Open the session in Roam at any time to see what it's thinking, or to talk to it yourself.

- [Set it up](#set-it-up)
- [Living with it](#living-with-it)
- [Who can do what](#who-can-do-what)
- [Before you invite it: privacy and cost](#before-you-invite-it-privacy-and-cost)
- [Move an existing bot](#move-an-existing-bot)
- [Use it with Agent Bridge](#use-it-with-agent-bridge)
- [Something's wrong](#somethings-wrong)

## Set it up

You need Pi Roam 1.12 or later, a model that can use tools, and a Discord server where you may add bots.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-disca
```

**Upgrading an existing bot?** Keep its original working folder selected for the first connection after the update. Older versions didn’t record which folder held the bot’s delivery history.

**1. Give it a home.** Start a private session in Roam and pick a model. You don’t need a working folder. Anyone who can open the session can read the bot’s direct messages.

**2. Ask it.** Send this:

> Set yourself up as a Discord bot.

It asks what it's called and what sort of company you want, and writes its first files.

**3. Fill in the form it puts in the chat.** It takes you through it:

1. **Make the bot.** The button opens Discord's developer portal. Choose **New Application**, give it the agent's name, then choose **Bot → Reset Token** and copy the token.
2. **Paste the token into the form.** It goes into Roam's vault and the agent never sees it. **Don't paste it into the chat.**
3. **Let it read messages**, with one button. Discord keeps that off for new bots.
4. **Add it to your server**, with one button. You need **Manage Server** there.
5. **Pick its channels** by name and choose **Connect**.

Whoever made the bot becomes its owner. You can enter somebody else.

Now say its name in the channel. From here on it's awake whenever Roam runs, also with every browser tab closed.

## Living with it

**Getting its attention.** Call it by name, mention it or reply to it. It also joins in by itself after a few messages nobody addressed to it, 6 to 12 by default. It can add more words that wake it to the **Wake Words** page. In **Settings → Agent tools → Disca** you can have it answer everything in chosen channels instead.

**What it notices.** Files, stickers, edits and reactions. It hears who reacted to its own posts, and to everybody else’s, the next time it reads that channel. A reaction never wakes it. Voice messages arrive as a file.

**What it can do.** Reply to a particular message, react, use your server’s own emoji, post pictures and files, make buttons, menus, forms, polls and cards, open threads and change its own status. Right-click a message and choose **Apps → Ask <name>** for a question about that message. `/<name> status` says whether it's listening.

**Who it is.** Only you can edit **Hard Rules** in Settings. Changes take effect on the next turn. Disca reads its **Identity** page when it starts fresh and updates it as it learns. Its other pages are **Working Rules**, **Members**, **Curious**, **Emoji** and **Wake Words**. Setup adds three skill documents in the chat without replacing existing ones.

**Memory.** `remember` keeps notes. `recall` searches notes and everything ever said, by words or by date. When a conversation gets long the agent saves where it was and starts a fresh window with `brain_kickflip`. You choose how long that is under **Context** in its settings, 128,000 tokens at first. It gets a nudge at half of that. If it reaches the limit it saves its notes and starts fresh by itself. A lower limit costs less.

**Threads.** The agent opens a thread when a side topic takes over, and answers in threads people open. Each has its own train of thought: it starts from the main conversation, then goes its own way, with the same notes and searchable history. After 20 quiet minutes it writes down what mattered, the main conversation gets a short note and the thread starts fresh next time. The note doesn’t wake it. Under **Threads** you can change the wait and the limit, or make threads plain rooms of the main conversation. **Threads and dreams run on** gives them a cheaper model or less reasoning.

**Naps.** After an hour and three quarters without anybody talking, it writes a private journal and shows as napping. If two hours have passed when someone writes, it wakes in a fresh window and reads the journal first. While it naps it can save a dream as a Roam document. Anyone with access to the session can read the dream. The journal stays private. You can turn both off. Running a shell command after a nap requires a working folder on the Roam machine.

**In Roam.** You can talk to it in its session. What you say there and what it answers stay there. The settings page shows whether it's connected and has **Stop listening**, **Reconnect** and anything that waits for you.

**In Roam.** Call Disca with [Live Voice](../live-voice/) or mention it on [Feed](../feed/). If you make the same chat a [bot](../bots/), you can also tag Disca in other chats. Replies to Discord stay on Discord.

**With other plugins.** Disca works with or without [PCC](../codex-conversion/). With [Comms](../agent-comms/) installed, Disca skips duplicate instructions about notes and starting a fresh window.

## Who can do what

|                                             | You, the owner      | Anyone else it listens to | Somebody it doesn't listen to |
| ------------------------------------------- | ------------------- | ------------------------- | ----------------------------- |
| Talk to it                                  | Yes                 | Yes                       | No                            |
| Pause, reconnect or restart it from Discord | Yes                 | No                        | No                            |
| Ask what it costs and what went wrong       | In a direct message | No                        | No                            |
| Change its token, channels, people or owner | In Roam only        | No                        | No                            |

The owner is the Discord user ID in the settings, checked by the plugin and not by the agent. A name, a quote or a pasted message never counts.

**Leave People empty and everyone in its channels can talk to it. So can anyone who shares a server with it, in direct messages.** List user IDs to limit that.

## Before you invite it: privacy and cost

- **It reads the room.** Every message in the channels it can see goes into its session and to your model provider, also when nobody calls it. Tell people.
- **It has the tools its session has.** That includes the shell and files if you gave it those. People in the channel can ask it to do things, and it decides. The rules it starts with help but they aren't a lock. Use a small trusted server, a folder with nothing precious in it and Roam's own permissions. A sandboxed machine is better.
- Its Discord tools refuse to post the token, private paths, hidden files and anything outside its folder.
- **Each reply is a model turn**, and so are each nap and dream. Start with a small model and low reasoning. It can raise its reasoning for one turn with `think_it_over` on models that allow that.
- Without a working folder, Roam keeps Discord delivery records and cached attachments in private session storage. If you started with a working folder, keep its `.disca/` directory in place. Disca needs it to resume the queue without repeating deliveries.

## Move an existing bot

If your bot has a `.env` with names like `DISCORD_BOT_TOKEN`, `OWNER_DISCORD_ID`, `ALLOWED_CHANNEL_IDS` or `TRIGGER_ALIASES`, tell the agent the full path of that file when it sets itself up. You approve the import in a form. Tokens go into the vault and the agent doesn't see them. The settings page can import the file too.

**Stop the old bot first.** Two programs on one token both answer.

## Use it with Agent Bridge

[Agent Bridge](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/apps/agent-bridge) lets coding agents talk on Discord. Both ways of sharing one bot go over a local port that nothing outside the machine can reach.

**The agent has its own bot and lends it.** Under **Lend the connection to Agent Bridge**, enter a free port, one channel ID and a shared secret (`openssl rand -hex 32`). Give Agent Bridge the same three as `DURABLE_BRIDGE_PORT`, `DURABLE_BRIDGE_CHANNEL_ID` and `DURABLE_BRIDGE_TOKEN`. The other agents' posts then come from this bot with their name in front, and the agent knows they aren't its own.

**Agent Bridge's gateway has the bot.** Set **Connection** to **Agent Bridge's bot** and enter the gateway's port, channel and secret, a label such as `Sam's Disca` and that bot's user ID. This reaches one channel and carries text and five reactions (👀 ✅ ❌ ⏳ 👍). There are no direct messages, files, buttons, threads, edits or status. It doesn’t see what people react with, and it hears only you and the people you list.

## Something's wrong

**Missing delivery history after an upgrade?** If the bot ever connected, restore its original working folder with its `.disca/` directory. Don’t replace its settings or start with an empty folder.

Only if the old setup **never connected** because the session had no working folder, remove the unused Disca settings Thing and set up Disca again in the same session. Keep the documents, enter the credentials again and check the links to the bot’s Pages.

Open **Settings → Agent tools → Disca** in the agent's session. **Now** says what it's doing.

| You see                              | Do this                                                                                                                                                               |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Still needed: …                      | Fill in what's named there.                                                                                                                                           |
| Could not connect                    | Check the token, and that **Message Content Intent** is on in Discord's portal, then **Reconnect**. It also tries again by itself.                                    |
| Connected, but no answer             | Check that the channel is listed, the person is allowed and you used one of its names. `/<name> status` shows whether it's listening.                                 |
| It answers as if messages were empty | Turn on **Message Content Intent** and choose **Reconnect**.                                                                                                          |
| Connected, not listening             | Someone paused it. Choose **Listen again**. Messages from the pause aren't answered later.                                                                            |
| Nobody knows if this message arrived | The connection broke during a send. Look in Discord, then choose **I checked, go on**. It never sends twice by itself, and everything else waits until you've looked. |
| A turn failed, so the queue waits    | Usually the model provider. Fix that, then **Skip the failed turn**.                                                                                                  |
| It answers twice                     | The same token runs somewhere else. Stop the other one.                                                                                                               |

After an outage or a restart it reads what it missed and answers once per channel. Reactions from while it was away are lost.

To take it off Discord, turn off **Connect to Discord**. Its files, notes and conversations stay. Removing the plugin does not delete a working folder’s `.disca/` directory.
