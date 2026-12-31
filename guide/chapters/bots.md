# Bring the same bot into different chats

Your walking group changed its meeting point, but Friday's invitation still sends everyone to a locked door. Give a bot called Pip the details in one chat, then ask it to check the invitation in another. Pip can explain the change and draft a correction.

## Give Pip a home

You'll need [Pi Roam](roam.html) 1.12 or later and a [model](models.html) that can use tools. The owner can install [Bots](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/bots):

```sh
pi-roam plugin install npm:@howaboua/pi-roam-bots
```

With the released version of Bots, open **Coding**, start a fresh chat in your project and choose **+ → New… → Bot**. Give it the name Pip. You can use an existing chat instead if you want Pip to remember that conversation.

With the [development version of Bots](package-pi-roam-bots-dev.html), choose **⋯ → New… → Bot** on the project itself. Pip gets a new chat under **Bots** in the sidebar. Choose its name together in the chat.

That chat becomes Pip's home. When Pip asks what you want to do together, tell it what to look out for.

> Let's call you Pip. You check our walking group's invitations. We've decided to meet at the library's side entrance at 6:30 pm for Friday's walk because the main doors lock at six. Please put that decision and the reason on your Decisions page.

Open the three dots beside Pip's home chat, choose **Settings** and select Pip. Under **Its pages**, open **Decisions**. You can correct the entry yourself.

## Check an invitation in another chat

Pip uses the model, tools and folder from its home chat wherever you mention it. What it hears elsewhere goes back to that chat, and everyone in the new chat can read its replies. Check who can see both conversations before bringing Pip in.

In a different chat, type `@` and pick **Pip** from the list. If it's missing, check that Pip has a name and that you can send messages in its home chat.

> @Pip Our draft says "Meet at the main library doors at 6:30 pm on Friday." Check it against what we decided and explain any correction.

Pip's reply should mention the side entrance and the time the doors lock. Back in its home chat, expand the notice about your mention to see what Pip received.

Pip gets your message and the preceding exchange, then reads along. Even if Pip stays quiet, each exchange it reads uses a model turn. In the released version, choose **×** beside Pip's name below the message box when you're finished. In the development version, click its face and choose **Remove Pip**. You can always tag it again.

## Hand over a longer job

For work that might take several turns, tag Pip again and say what you want back.

> @Pip Take this on as a job. Draft an invitation for Friday's walk and a reminder under 100 characters. Check both against Decisions, count the reminder's characters and post the drafts here. Don't send them to the group.

Open **+ → Jobs** and choose **All bots**. Expand the job to see how far Pip got. If it's **Waiting for you**, answer in **Inbox** or in Pip's chat. The result comes back to the chat where you asked. **Cancel** ends the job but leaves anything Pip already made.

## Decide what Pip can do on its own

By default, Pip can look for work when everyone has left the project. Turn off **Works by itself once you’ve left** in its settings to stop that. This doesn't cancel jobs you gave it.

Use **Rules** in Pip's settings to say what it may do alone and when it must ask first. Only people can change these instructions. To block access to private material, use [permissions](safety.html).

## Set rules together

You need the development version to edit rules together. Open **Settings → This Pi → Bots** and select Pip.

**Hard rules** are for people to set. Use the **Working Rules** page for habits you want to refine together, like checking the meeting point before suggesting a headline.
