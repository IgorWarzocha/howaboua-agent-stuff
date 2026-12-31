# Get a message when a new recording arrives

Have Pi check a folder every 30 minutes and tell you when someone adds a recording. You'll test the alert with a single file, then check that the next run stays quiet.

## Choose a folder Pi can reach

Ask the owner to install [Routines](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/routines) if it's missing:

```sh
pi-roam plugin install npm:@howaboua/pi-roam-routines
```

Open the [Roam](roam.html) chat where you want the alerts. Leave **Use tools in scripts** on under **Code mode** in settings. Pi needs access to the folder on the machine where it works. A folder on your laptop won't do if Pi works on a server that can't see it.

A routine can use the chat's tools and permissions while you're away. Pick a project where everyone in the chat may see the filenames. For this example, use a folder called `Recordings`.

> Find the Recordings folder in this project. Tell me its full location and how many files it contains. Don't open any files.

Check the location before you go further. If Pi can't find it, give it the full path or ask it to create an empty practice folder.

## Schedule the check

> Save a routine called New recordings. Every 30 minutes, check the Recordings folder for filenames ending in .wav or .mp3. Remember the names already there. Post only new names in this chat, once each. Don't open or change the files. If you can't read the folder, report a failure. Use a script that can do this on its own.

Pi tries the script before saving it. This first check gives it a list of names to ignore. The trial result goes to Pi, so don't expect an alert for existing files. If the script fails, Pi needs to fix it before it can save the routine.

## Test the alert without waiting

1. Add a short test recording with a new name, such as `waves-test.wav`, to the folder.
2. If you own the Pi, open **+ → Routines** in the chat. Expand **New recordings** under **This chat** and select **Run now**. Otherwise, ask Pi to run the routine now.
3. Look for `waves-test.wav` in the chat. Run the routine once more without adding anything. **Recent runs** should show **Nothing new** and the chat should stay quiet.

![In the development version's overview, the first test run reports waves-test.wav and the next finds nothing new.](images/roam-routines.webp)

**Run now** is a real run. It can post a message and update the list of names under **Remembers**. If you see **Needs a fix**, expand the routine and check the latest error. If someone renamed the folder, give Pi the new location and ask it to update the existing routine.

The released version of Routines retries a failed run after five minutes and pauses after a second failure. The [development version](package-pi-roam-routines-dev.html) alerts the agent on the first failure and keeps the normal schedule.

To check several chats at once, use **Everywhere** in the pane. In the development version, you can also open **Routines** in the sidebar for the overview shown above. Select a chat name there to jump back to the conversation.

## Decide when to involve Pi

The filename check runs without using a model turn. A weekly editorial report takes judgement, so give Pi a separate task:

> Set up a Friday roundup. Every Friday at 16:00 Europe/London, compare this week's recording filenames in the Recordings folder with the episode plan in our project notes. Tell me which interviews still seem to be missing. Flag any guesses.

This costs a model turn each Friday and needs access to your project notes. If you leave out the time zone, the server's time zone applies.

Use **Pause** to stop checks temporarily. **Resume** skips missed runs. Once the series ends, choose **Delete** to remove the routine and its memory. The recordings stay in the folder.

## Schedule a check in terminal Pi

[Pulses](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/pulses#run-from-a-checkout) is a separate extension for terminal Pi. Only the development version is available. Follow the installation steps in the Pulses guide first. To run a check you need a worker service such as [Shepherdr](teamwork.html) with Herdr. Keep the main Pi terminal session open for the schedule to work.

Create `.pi/pulses/recordings.md` in the project containing `Recordings`:

```markdown
---
schedule: every 30m
---

List the .wav and .mp3 filenames in Recordings without opening the files.
Report the names added since your last check. On the first run, report the count only.
```

In the main Pi session, enter `/pulses recordings` to start a worker now. Check its count, then add a test recording and wait for the next scheduled check. To stop scheduling without deleting the task, add `enabled: false` beneath `schedule: every 30m` inside the two lines of dashes.
