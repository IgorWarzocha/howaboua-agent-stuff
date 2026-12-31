# Try out a plan with Cards, reactions and polls

Find out how many people you can invite to a games night for £100. A card lets you change the guest count and see the cost straight away. A reaction tells Pi what you think of a particular reply, even if the conversation has moved on.

## Add the controls to Roam

Ask the owner of your [Roam](roam.html) installation to add [Cards](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/cards) and [Reactions](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/reactions). They work independently.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-cards
pi-roam plugin install npm:@howaboua/pi-roam-reactions
```

## Try a few guest counts

Send this in chat:

> The hall costs £60 and snacks cost £4 per person. We have £100. Make a card with a slider for 4 to 16 people. Show the total and how much we're under or over budget. Add a button called 'Plan the snacks' that sends you my guest count and asks for a shopping list.

Slide to 10. That's £100 exactly. Try 11 and the card should show you're £4 over. You can go back and forth without sending a message each time. If Pi gives you a list of prices instead, check **Draw cards** in the Cards settings and ask for the slider again.

![With eleven guests, the total comes to £104. That's £4 over budget.](images/roam-cards.webp)

Set it back to 10 and choose **Plan the snacks**. Look for your choice in the chat. A button that replies to Pi sends the filled fields along with it. Until then, your draft stays in this browser.

## Share the shopping

In the released version of Cards, ticks stay in your browser. If you're shopping together, ask for a checklist in a shared chat with a button that posts what you've bought. Press it to let the other shopper know what's left.

To share ticks as you shop, you need the [development version of Cards](package-pi-roam-cards-dev.html). In a chat you can both write in, ask:

> Turn the shopping list into a shared checklist card. Give each item its own tick box and include the quantity.

Look for **Shared checklist**. Tick off an item you already have, then ask the other shopper to check that it shows up as done. Pi can read the list too. Ask it what's left to buy.

Cards stay in the conversation. Nobody gets an Inbox request. If you need Pi to wait for a decision, use [Ask](ask.html) instead.

## React to the shopping list

Wait until Pi is idle. Open **React to this reply** beside the original shopping list. Each person can pick their own reaction.

With the default choices, **OK** and **Reconsider** wait for your next ordinary message. Choose **Reconsider**, then send:

> The hall now costs £70. Which snacks could we drop to keep the shopping under £30? We've already bought the crisps, so keep those.

Slash commands and messages queued while Pi is busy leave feedback pending. Pick the same reaction again to remove it. You can't withdraw feedback Pi has already received. A reaction doesn't approve a pending request.

A small arrow means Pi gets the reaction right away. By default, **Verify** and **Push** both work this way. **Push** sends the word "Push". In a coding chat, Pi may take that as a request to send your code changes to a shared project.

To change the timing, open **Settings → Reactions**, select the reaction, change **Send right away** and choose **Save changes**.

![OK and Reconsider wait for the next message. Push and Verify go right away.](images/roam-reactions.webp)

## Ask viewers to vote

With [Streaming Toolkit](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/streaming-toolkit) installed, choose **Create poll** beside the message field. Ask which meal to make, enter the options and choose how long voting stays open.

Signed-in viewers can change their vote or react with emoji without starting an agent turn. When voting closes, choose **Send results to agent** and confirm if you want the tally in the chat. Otherwise the results disappear after an hour or when you replace the poll.

## React in terminal Pi

Cards need Roam. [Pi Reactions](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/reactions) also works in [the terminal](terminal.html). If you don't have the `pi-extensions` or `pi-stuff` bundle, install it first:

```sh
pi install npm:@howaboua/pi-reactions
```

Start Pi in fullscreen mode for mouse clicks:

```sh
pi --tui-mode fullscreen
```

Click 🫥 below a finished reply to open the picker. The terminal shows icons without timing arrows. On a fresh install, 👍 and 👎 wait for your next message. 🔍 and ⬆️ start work immediately. Existing choices in `~/.pi/agent/reactions.json` take precedence.
