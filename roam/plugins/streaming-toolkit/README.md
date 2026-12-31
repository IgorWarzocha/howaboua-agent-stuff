# Streaming Toolkit

Run live polls and share temporary emoji reactions in a Pi Roam chat.

~~~sh
pi-roam plugin install npm:@howaboua/pi-roam-streaming-toolkit
~~~

## Polls

In an existing chat, select **Create poll** beside the message field. Add a question, 2–6 choices and a duration of 1–60 minutes. Anyone signed in who can read the chat can vote, change their vote and see live totals.

Anyone who can send messages can create a poll, close it early or share the final tally. Select **Send results to agent** and confirm to send a normal chat message under your name. Voting and closing a poll never start an agent turn.

Individual choices are discarded when voting closes. Results disappear an hour later or when another poll replaces them. Results sent to the chat stay in its history.

On Linux, polls survive Roam restarts when private RAM-backed storage is available in `/dev/shm`. Overdue cleanup runs when the plugin next starts. Elsewhere, including Windows and macOS, restarting Roam clears polls. Don't count on polls surviving a reboot.

## Chat reactions

Anyone signed in who can read the chat can select the heart-plus button beside a message from a person or agent. Choose an emoji to share it with everyone watching. Totals count taps, not unique people. These reactions don't reach the agent or start a turn.

The counts expire. Streaming Toolkit keeps them in memory, without a list of who reacted. Restarting the worker clears them.
