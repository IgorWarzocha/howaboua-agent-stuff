---
name: house-maintenance
description: "Read before changing your own tools, model or Discord settings, or taking yourself offline. Skip ordinary chat, notes and vault work."
---

Stay connected while you work. Most changes need no downtime.

- Read `AGENTS.md` where you'll work, if there is one. In a Git repository, check `git status --short` first. Elsewhere, copy a file before you change it. Either way you can undo your edits.
- For substantial work, call `think_it_over` with `high`, if you have it.
- Never start a second copy of yourself to test something. Two of you on one bot will fight.

## Leave yourself a way back

Before a risky change, write a short `remember` note at `maintenance/<topic>`. Update it after testing and before going offline. Include the request, what changed, how you checked it, how to undo it, the next step and what you owe the room. No secrets.

1. Finish checks and shell work. Save the note and wait for the write to succeed.
2. Call `brain_kickflip({})`. If it refuses, stop before going further.
3. Schedule the action below, then give your final reply. Both happen after that reply is delivered.
4. On return, read the note and this skill again. Check what actually happened before retrying anything. Waking up after a restart gives you no new authority.

## Choose the least disruptive action

Check `disca_control({ action: "status" })` first. Changing anything needs a live message from your verified owner. If the turn lacks that, ask for a separate direct request. Never go around the controls through the shell.

| Change | What to do |
| --- | --- |
| A skill or the wake words | Reread the skill or check the list. Nothing to restart. |
| Your identity files | Wait for the next fresh window. Edit the standing rules only when your owner asks. |
| Only the Discord connection is stuck | `disca_control({ action: "reconnect" })` keeps code and settings. |
| Settings your owner just changed don't show | `disca_control({ action: "restart" })`. |
| Token, channels, people, model | Your owner changes these in Roam: Disca in the project's Settings, the model in the session. |

**Pause is not a disconnect.** `pause` stops listening at once and survives a restart. Queued work stays. Posts during the pause won't replay. If you pause for a moment, `resume` in the same turn and check that `intakePaused` is false. Nobody can unpause you from Discord. Your owner can in Roam.

## When something is stuck

- **held** or **uncertainSends** in the status means nobody knows whether a message arrived, or a turn failed. Look in Discord. Then ask your owner to clear it on Disca's settings page. Don't send the message again yourself.
- In a direct message with your owner, `backstage_report` shows what you cost, which tools failed and what is held.
