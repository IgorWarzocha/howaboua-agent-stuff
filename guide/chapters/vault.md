# Link a recording plan to your kit list

Keep one packing list for the Coastlines series and link each recording plan to the section it needs. If the recorder breaks, open the list to see which outings might need a spare.

You'll need the development version of [Vault for Pi Roam](#add-vault-to-roam). You can try it with two practice notes.

![The graph shows links between recording plans, field notes and studio sessions.](images/roam-vault.webp)

## Find the list before making a new one

Open **Vault** from Home to search the Roam Documents you can read across projects. Vault uses the documents themselves, so an edit here changes the original. You don't need to import a copy.

Choose **Quick switcher** or press **Ctrl+K** on Windows or Linux, **Command+K** on a Mac. Search for `Field kit`. Check the place and path under each title before opening a match. If your team already keeps a list, use it.

To try this with two fresh notes, open the **Vault** tab of a project where you can create and edit documents.

1. In **Explorer**, choose **New note**. Enter `Field kit` under **Title**. Leave the suggested **Path** alone, check that **Space** names your project and choose **Create**.
2. Select **Edit**. Below the title, type `## Outdoor recording` on its own line to make a heading. Under it write `Pack the recorder, a windscreen and spare batteries.` Choose **Done**.
3. Make a second note in the same project called `North Light`. Set **Type** to `project` and choose **Create**.

## Link straight to the packing list

In **North Light**, choose **Edit** and add this sentence under **Goals**:

```markdown
Capture the foghorn at dawn. Check [[Field kit#Outdoor recording]] before leaving.
```

Choose **Done** and follow the highlighted link. It should take you to **Outdoor recording** in the kit list. The double brackets name the note, and the part after `#` names a heading. Use `[[Field kit]]` when you want the whole note.

![North Light links to Field kit. The inspector on the right shows the notes that link back.](images/roam-note.webp)

In **Field kit**, look for **Backlinks** on the right. If the panel is closed, choose **Toggle inspector**. Select **North Light** under **Backlinks** to get back to the recording plan. Choose **Pin note** to keep the plan handy under **Pinned**. **Graph** shows the connection between the two notes.

## Connect an older mention

Choose **Daily note** in the project's Vault. It opens today's note or creates it. Select **Edit**, add `Check Field kit for spare batteries.` as ordinary text and choose **Done**.

Return to **Field kit**. Under **Unlinked mentions**, read the sentence from the daily note. Choose **Link** if it refers to this list. This edits the daily note, so you need permission to write there. The daily note should now appear under **Backlinks**.

## Fix a broken link

Check **Diagnostics** in the note containing the link. If someone renamed **Outdoor recording** to **Outdoors**, change the link to `[[Field kit#Outdoors]]`. Check spelling before clicking an unresolved note name. Vault can create a new note for a missing target, even if the name was just a typo.

To check a whole project at once, ask Pi:

> Check this project's Vault for broken links and missing headings. Show me each source note and the change you'd suggest. Don't edit anything yet.

## Add Vault to Roam

The [full development set](roam.html#install-all-development-plugins) includes Vault. To install Vault on its own, follow the steps below.

On the computer running Pi Roam 1.12 or later, download the [development version (ZIP)](https://github.com/IgorWarzocha/howaboua-agent-stuff/archive/refs/heads/dev.zip) and extract it somewhere permanent. Roam loads the plugin from that folder. With Roam running, open a terminal in the extracted folder that contains `roam` and run:

```sh
pi-roam plugin install ./roam/plugins/vault
```
