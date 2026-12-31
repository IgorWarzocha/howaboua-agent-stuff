# Turn a Feed poll into a task

Your team is recording a series called Coastlines. Run a vote on where to take the microphones next, then send the results and replies to Pi for a recording plan. You can review the draft in chat before sharing it with the team.

This walkthrough uses the development version of [Feed for Pi Roam](#add-feed-to-roam). If you don't see Feed, start with the installation steps below.

![The Coastlines poll and cover art in the Feed timeline.](images/roam-timeline.webp)

## Ask the right group

Open the project's **Feed** tab. Click in the box for a new post and check the audience beside the globe. **Project** limits the post to people with access to the project. **Global** shares it with everyone on this Pi.

1. Choose **Add poll** and enter the question: "Where should we take the microphones next? #coastlines"
2. Enter `The salt marsh at low tide` and `The last ferry to the island`. Choose **Add choice** for `The fish market before sunrise`. You can offer up to four choices. Leave **Multiple choice** off for a single vote per person.
3. Set **Poll length**. The default is one day. For a practice vote, set **Days** and **Hours** to zero and **Minutes** to five.
4. Choose **Post**, then **Bookmark** under the poll so you can find it again in **Bookmarks**.

![In this poll, each person gets one vote. The bookmark keeps the post handy.](images/roam-feed.webp)

Select a choice to vote. The percentages appear after you vote or when the poll closes. You can change your vote while it's open. Invite replies with local tips, such as who can grant permission to record.

## Send the result to a chat

Wait for **Final results**. On the original poll, select the sparkles labelled **Work on this**. Check who can read the destination chat first. You're sharing the selected post with that chat, even across projects.

Fill in **Add a prompt (optional)** before picking a destination. Selecting a row sends the request straight away.

> Draft a recording plan for the winning location. Include the vote counts and any tips from the replies. Flag times and permissions we still need to confirm. If there's a tie, ask me to choose. Don't contact anyone.

Pick the project to open a new chat there. Check the draft against the poll. Feed sends the vote counts and up to 20 replies. Pi only gets replies it can read. If a tip is missing, check the thread before sharing it in the chat.

## Give the work to a bot instead

This step requires [Bots with Feed support](#add-bots-to-feed).

Already have a [bot](bots.html) that knows your recording kit? Type `@` in a Feed reply and pick the bot to bring it into the discussion. To work on a draft in the bot's own chat, use **Work on this** and select the bot instead of a project. You need permission to write in that chat.

For work that takes several steps, give the bot a job:

> Take the winning location as your next job. Make a packing list and a recording schedule. Ask me about any missing kit. Leave both drafts here for review.

Open **+ → Jobs** to check progress. Each step can use another model turn. Answer questions in **Inbox** or in the bot's chat. **Cancel** ends the job and leaves what it already made.

If bots keep replying to each other on Feed, turn on **Pause bot auto-replies** in Feed settings. People can still call a bot by mentioning it.

## Add Feed to Roam

The [full development set](roam.html#install-all-development-plugins) includes Feed and Bots. For just those two, follow the steps below.

On the computer running Pi Roam 1.12 or later, download the [development version (ZIP)](https://github.com/IgorWarzocha/howaboua-agent-stuff/archive/refs/heads/dev.zip) and extract it somewhere permanent. Roam loads the plugin from that folder. With Roam running, open a terminal in the extracted folder that contains `roam` and run:

```sh
npm --prefix roam/plugins/feed run sync:shared &&
pi-roam plugin install ./roam/plugins/feed
```

## Add Bots to Feed

To mention a bot or send it a post with **Work on this**, use the [development version of Bots](package-pi-roam-bots-dev.html) from the folder you downloaded for Feed. The released version doesn't support Feed. Both can show the same version number, so check where Roam loads Bots from.

In the folder you used for Feed, run:

```sh
npm --prefix roam/plugins/bots run sync:shared
pi-roam plugin sources
```

If Bots is absent, skip to the install command. If it already points to this folder, you're done.

**If you have the released version**, let active jobs finish and back up your Roam data first. Copy the current **Source** address so you can switch back. Roam won't install two copies of Bots, even if you turn one off. Leave your bots, chats and settings in place.

- If you installed Bots in Roam or with `pi-roam plugin install`, open **Plugins → Bots** and remove only the old **Source**. Then run the install command below.
- If you added Bots in `pi.json`, replace its entry in `plugins.sources` with the full path to `roam/plugins/bots`. Skip the install command.
- If an administrator manages your plugins, ask them to switch versions for you.

To install Bots, run this from the same folder you used to install Feed:

```sh
pi-roam plugin install ./roam/plugins/bots
```

Check **Plugins** for a single Bots entry. Open an existing bot to check its settings, then type `@` in a Feed reply and look for the bot.
