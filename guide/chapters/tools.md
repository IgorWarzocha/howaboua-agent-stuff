# Save a calculation for your next chat

Use Pi Codex Conversion (PCC) to work out how many packs of card to buy for a workshop after counting the sheets you have left. Save the calculation in a project notebook so you can run it again next term in a fresh chat.

## Decide when to use PCC

For a one-off question, Pi's usual tools may be enough. PCC helps when the agent needs to combine several steps, such as reading a stock list, calculating shortages and updating just the quantities in a shopping list.

The agent writes a short program called a **cell**. A cell can call several tools and keep results for the next cell. The agent can also edit a file with a **patch**, which shows you exactly which lines changed. You don't have to write code. PCC works with any [model provider](models.html), even without a Codex account.

## Install PCC

In [Roam](roam.html) 1.12 or later, choose **Plugins → Add plugin** and enter:

```text
npm:@howaboua/pi-roam-codex-conversion
```

For [terminal Pi](terminal.html), use the latest release with Node.js 22.19 or newer. The notebook needs Node.js 24+ or Bun 1.4+. Run this in your shell, then start Pi:

```sh
pi install npm:@howaboua/pi-codex-conversion
```

Choose a project you trust. Check any existing `.pi/notebook.ts` before you start. Cells can use the agent's tools, including commands that change files.

## Check the arithmetic in a cell

> Use a cell to work out how many packs to buy for 18 people. Each person needs two sheets of card. I have five loose sheets and the shop sells packs of eight. Show the shortage, whole packs to buy and leftovers. Don't change any files.

You need 36 sheets. You're short by 31, so four packs give you one spare. Now try a case where you shouldn't buy anything:

> Use the same calculation for two people. How many sheets will I have left?

The answer should be zero packs and one sheet left. If the agent suggests buying a pack, ask it to deduct stock before rounding up.

Open **Steps** in Roam or press **Ctrl+O** in terminal Pi to see the code and output. To see code previews without expanding each cell, choose **Tool details → preview** here in terminal Pi:

```text
/pcc display
```

## Reuse the calculation in another chat

Cells can keep values during the conversation. To make the calculation available to other chats in this project, ask:

> Save the tested calculation in PCC Notebook as `cardPacks`. Let me supply the headcount, sheets per person, stock and pack size. Add a short comment explaining the inputs. Run both examples again.

In Roam, open **+ → PCC Notebook**. Look for `cardPacks` under **Scripts**. You can ask the agent to run it from there. In terminal Pi, open the notebook in your editor:

```text
/notebook
```

The script lives in `.pi/notebook.ts`. Values saved with `store()` go in `.pi/notebook.json`. Both files are plain text and shared across the project. Keep passwords and keys out of them.

Start a new chat in the same project:

> Run `cardPacks` from the notebook for 21 people, two sheets each, five in stock and eight per pack.

You should get five packs and three spare sheets.

## If the script is missing

In Roam, check **Run code in cells** and **PCC Notebook** in PCC settings. Turning cells off restores Roam's usual tools. In terminal Pi, open:

```text
/pcc
```

Check **PCC Notebook** and **Model scope**. **Current model** lets you turn PCC on or off for just that model.

If you see **VM Code**, cells still work but the notebook doesn't. Check the Node.js or Bun version. If Pi reports that Psychoscript is missing, reinstall [PCC](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/codex-conversion) with optional dependencies.
