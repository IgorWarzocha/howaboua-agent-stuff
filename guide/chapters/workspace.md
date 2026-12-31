# Keep the terminal conversation readable

When Pi checks a folder of booking records, you want to see which months are missing, not every file it opened. Chill folds those steps away. You can still inspect a failed check, use Suggestions to draft a follow-up or look back through earlier sessions in Observatory.

## Fold routine work with Chill

These extensions work independently in the latest [Pi terminal](terminal.html). Run installation commands outside Pi, then start Pi again in the folder where you want to work.

[Chill](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/chill) is only available as a development version. Pi loads it from a folder on your computer. If you'd rather use released extensions, skip to Suggestions.

You'll need Git, Node.js 26.15.1 and [Bun](https://bun.sh/). Run these lines in a folder where you want to keep Chill. If you already have a copy, open its top folder and skip the first two lines.

```sh
git clone --branch dev https://github.com/IgorWarzocha/howaboua-agent-stuff.git
cd howaboua-agent-stuff
bun install --frozen-lockfile
pi install ./pi/extensions/chill
```

Chill folds activity automatically. Start Pi in a folder with sample booking files named by month, then ask:

> Check which months have booking files in this folder. List any gaps from January to December. Tell me if there's anything you couldn't check. Don't change any files.

The **Working** row shows elapsed time. It changes to **Worked** when Pi finishes or **Stopped** if you interrupt it. Questions that need an answer stay visible.

Click the row to see the steps in order, then click a step to read its result. Errors have a different colour but don't open automatically. Press **Ctrl+O** for the full details without a mouse. If Pi couldn't read a folder, a missing month might just be in there.

To restore the usual display for this session, enter:

```text
/chill
```

Run it again to fold the steps back up. Neither view changes what Pi saves.

## Edit or dismiss the next question

[Suggestions](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/suggestions) comes with the Extensions and Stuff bundles. It's on by default and uses your chat model. Even a draft you ignore counts towards your quota and may cost money. To install Suggestions on its own:

```sh
pi install npm:@howaboua/pi-suggestions
```

After a reply, leave the editor empty. If a draft appears in dim text, press **Right Arrow** to insert it. A long preview may be cut short, so read the full draft before pressing **Enter** to send. You could add "Check the archive folder too" before sending. To dismiss a preview, press **Esc** or start typing.

To stop drafts or change what Pi suggests, enter:

```text
/suggestions
```

Choose **On/Off** then **Off**, or edit **Instructions** to guide future drafts. These settings apply across sessions. Choosing a different provider under **Model** sends it excerpts of your conversation.

If you also use [Pi Roam](roam.html), its [Suggestions plugin](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/suggestions) has a separate switch. In **Settings**, open **Suggestions** and turn off **Suggest my next message**.

## Check whether an error mattered

[Observatory](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/observatory) needs Node.js 22.18 or newer and a separate install:

```sh
pi install npm:@howaboua/pi-observatory
```

The dashboard reads saved sessions locally without calling a model. It has no login. Anyone who can reach it can read session text, including secrets. Keep it on your own machine.

In Pi, enter:

```text
/observatory
```

Your browser opens on the current session. If it doesn't, open the link Pi prints. For an earlier check, open **Filters**, choose **All sessions**, select the project and dates, then **Apply filters**.

In **Overview**, select **Errors** and click the time of a failed step. Compare **Result** with the nearby messages under **Context**. A failed read still counts if Pi tried again successfully. Check that the retry covered the missing month before you ask Pi to repeat the whole job.
