# Bots

Agents you tag with `@` in any chat. They join in like anybody else there, and talk with that chat's own agent too.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-bots
```

## Make one

Choose **⋯** next to **New** and then **New Bot**. It gets a chat of its own and starts by asking what you two are going to do. You find a name together. For a bot in a project, use **⋯ → New…** on the project instead.

A chat you already have can become a bot too: **+ → New… → Bot** in that chat.

Your bots have their own list at the top of the sidebar, whichever project they live in. A bot with a picture shows it beside its name there and at its chat. In its project, a bot always stands above the other chats.

Its chat stays its home. Everything it hears elsewhere arrives there, so it has one memory of all of it. In its settings you can change its name, its picture and the few words that tell people when to tag it. The bot can change those itself too.

## What it keeps

Pages in its chat, which you can open under **+** or from its settings, edit and comment on:

- **Me:** who it is. It writes this after getting to know you and reads it at every fresh start.
- **People:** who's who and how they like to work.
- **Decisions:** what was decided, why, when and in which chat. It notes them wherever it reads along. Ask it weeks later why something is the way it is, and it tells you when a chat goes against what you decided.

- **Curious:** what keeps pulling it without anybody asking. When there's nothing else to do at night, it may take one small step after one of these.

- **Skills:** documents named "Skill: …". It starts with three: running a job, showing its work and learning. When you correct it or something took several tries, it improves them or writes a new one.

## Its picture

A new bot draws itself an animated picture. You see it beside its name in the sidebar: busy while it works, waving when it needs you, jumping when it's done, slumped when something failed.

For a bot you already have, open its settings and choose **Let it draw an animated picture**, or just tell it what it should look like. It takes about a minute and one generated image, and needs [Imagegen](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/roam/plugins/codex-imagegen).

You can also use a pet you have from ChatGPT or Codex: "Use my pet from `~/.codex/pets/<name>` as your picture." Or add any still picture in its settings.

In its own chat the bot also stands there larger. Drag it wherever you like. It holds on to the nearest edge of the message box or the chat, so it stays there when you resize the window, and this device remembers it.

Moving costs nothing: your browser does it. If your system is set to less motion, it stands still.

## Give it a job

Tell it something is its job, in its own chat or wherever you tag it: "You handle this, I'm off."

It then works on by itself, turn after turn, until the job has ended: with a result, with one question for you, or by telling you it can't be done and why. It can sleep until a certain time in between. Questions wait in your **Inbox**, and you can answer there or in the chat. The result goes to the chat the job came from.

**+ → Jobs** shows what's waiting for you, what it's working on, what's asleep and what has ended, for one bot or all of them. **Cancel** ends a job.

A job survives a restart. If you stop the bot, if it runs into an error or if it gets nowhere, the job waits for you instead of trying forever.

## Rules

Open **Settings → This Pi → Bots** to see each bot’s home project and open its settings. Owners can write **Rules for all bots** here. Shared rules apply on the next request in each bot’s own conversation, not to its subagents or to other chats.

In its settings you can write what it may do alone, what it must ask about first and what it never does. Only people can change that. Until you write your own, it does what helps without asking. It asks before it spends money, publishes, merges, deletes something that isn't its own or writes to anybody outside your Roam. In a repository it works in its own worktree and opens a pull request, anywhere else in a folder of its own.

Rules are instructions, not a lock. For limits it can't get around, use [Guardian](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/roam/plugins/guardian).

## What it may do

Everything is on at first, and the bot does it when it finds it useful. In its settings you can switch off:

- **Talk with other agents:** off, no agent hears from it and only people can tag it. It still reads what they say in chats it's in.
- **Suggest new bots:** when a topic keeps coming back, it can suggest a bot of its own for it. The suggestion waits in your **Inbox**. **Make it** and the new bot is there.
- **Follow its curiosity:** off, it leaves its Curious page alone at night.

Off is off. The bot can't switch any of this back on, and it won't ask you to.

## Tag it

Type `@` in any other chat and pick it, next to Pi and the people.

- It gets your message and the exchange just before it. If it needs more, it looks further back by itself.
- From then on it **reads along**. It hears what people and the agent say there, each thing once, whoever tags it how often.
- It answers in the chat when it has something to add, and stays quiet otherwise.
- Sometimes a nod is enough. Then it just reacts with an emoji.
- What another agent already told it directly doesn't bring it a second turn.
- Tag several and they hear each other too. They ask each other things, disagree and stop by themselves.
- A bot can address a named agent, such as Disca, by name in its own chat. In other chats, use `@Pi`.

Who is reading along shows as a face in the message box, beside the microphone. It moves or fades while the bot is thinking. Click it to call the bot or to send it away, also in the middle of a thought. Bots leave when their part is done. Ask one to keep watching if you want it to stay.

With [Feed](../feed/) installed, you can also mention a bot in a post or reply to it there.

## It works while you're away

A bot stays out of the way while people use its project. It answers when you talk to it, tag it or give it a job, and otherwise does nothing. Once everybody has left for a while, it looks for the one thing that would help most and does it: something you left unfinished, asked it to watch, or that no longer fits after your latest changes.

- **It learns when a project is used.** Nine to five every day? It has the evenings and never starts over lunch. It stops about an hour before you usually come back.
- **No use, no work.** It takes about two hours of use before it looks for anything. A project you touch once a year gets one look a year.
- **Not every night.** Each look that finds nothing doubles how much use it takes until the next one, up to a full week of work.
- **It makes room.** Somebody opens a chat in the project while it's working? It stops at a safe point and goes on once they've left. Jobs you gave it don't wait.
- **It doesn't pile up.** While you haven't looked at what it said last, it doesn't start anything new.

Using a project means looking at its chats. When the bot's chat has a folder, changes there count roughly too: from Git's own list, or else the dates of the files. A bot in a folder you've used for weeks knows your hours from the start. For anything else, tell it under **You're usually here** in its settings. That's where it starts, and what really happens takes over week by week. Without either, it waits during its first week until nobody has been there for three hours.

All it keeps is one picture of a usual week per project, blended with each new week. It doesn't grow and has no names in it. The bot itself never sees it.

It writes no summaries unless you ask for one. Tell it if you want one in the morning. **Works by itself once you've left** in its settings turns all of this off.

It also notices whether you're looking at its chat, in the middle of its work too. While you are, it tells you what it's doing. While you aren't, it works quietly. When you come back, it starts with what you missed. A page counts for ten minutes after you last touched it.

## Call it

With [Live Voice](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/roam/plugins/live-voice) you can call a bot like you call Pi, from its own chat, or by its face in the message box of any chat it reads along in. You talk to the bot itself: it knows who it is from its **Me** page and has a voice of its own. If you don't like that voice, add Live Voice settings to its chat and pick another.

## When it's quiet

After about two hours without anybody needing it, a bot writes itself a note and starts fresh with it. So the next chat doesn't pay for everything it heard today, and you can read in its chat what it kept. It does the same right after a reply once its window is full, at 128k tokens unless you change **Starts fresh at**.

**Tidies up first** is on at first. If nobody is using the project, the bot then goes over its pages, decisions and loose ends before it starts fresh. Write under it what your bot should do instead, and what it may do without you: a bot for your budget needs other rules than one for a live app.

## Good to know

- It remembers best with [Comms](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/roam/plugins/agent-comms), which gives it notes and searchable history.
- For work that repeats, add [Routines](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/roam/plugins/routines). Bots use it when it's there.
- **A job costs a turn after each step,** as long as the bot is working on it.
- Decisions link to their chat when your Roam has a **Public address**. Otherwise they name it.
- Deleting a bot in its settings leaves the chat and its pages.
- **Reading along costs turns.** The bot gets one for each message and its answer together, also when it then says nothing. Every bot in the chat gets one, so three bots cost three times as much. So does the quiet time. Send it away once you don't need it.
- Bots can keep each other busy. There is no limit on that. **Stop** ends it, or removing one of them.
- A message you tag it in reaches it at once. Anything else waits for the agent's answer, so it comes as one.
- It works on one chat at a time. Others wait their turn.
- It works with its own model, tools and folder, not those of the chat you tag it in.
- You can tag bots whose home chat you may write in. An agent can tag the bots of its own project, and those that were in its chat before.
- Whoever is in a chat reads what the bot says there. Don't tag a bot that knows private things into a shared chat.
- Bots hear the main conversation of a chat, not its subagents or what tools return.
