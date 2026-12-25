# Cards

Your agent can answer with something you use instead of something you read: options to pick, a form, a table, a chart, a checklist, a small calculator.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-cards
```

There is nothing to set up. Ask as usual, and the agent draws a card when that beats a paragraph. You can also ask for one: "compare these three as a card", "make me a packing list I can tick off".

- **Clicking a button that answers** sends your choice and what you filled in as your next message.
- **Everything else happens in the card**, without the agent: sliders recalculate, lists tick, sums add up. That costs nothing.
- **What you ticked or typed stays** after a reload, in the same browser.
- **Cards are sealed off.** They can't reach your Roam or your files, or load anything from the web, pictures included.

For bigger things, such as a dashboard you keep open beside the chat, ask for a widget. Roam has those built in.

## Settings

**Draw cards** turns them off for an agent and everything below it.

## Good to know

- The first card on a page downloads about a megabyte. The ones after it don't.
- The agent learns only the parts a card needs. That is roughly 1,000 tokens with the first card in a chat and little after that.
- A broken card goes back to the agent before you see it.

Cards are drawn with [OpenUI](https://openui.com).
