# Split a job between agents

Can you cover the cost of a printmaking class at £12 a ticket? Give one agent the budget and another the room limit. You'll see where their answers clash and get a price that works before you advertise.

## Choose where to run the team

A swarm puts one agent in charge of dividing the work and checking the result. Roam and terminal Pi keep separate boards and notes.

In [Roam](roam.html) 1.12 or later, the owner can install [Comms](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/agent-comms). It works with Roam's own agents. Under **Settings → Comms → Tools**, leave **Board** on.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-agent-comms
```

In [terminal Pi](terminal.html), [Agent Comms](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/agent-comms) supplies Board and Notes. [Shepherdr](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/shepherdr) starts workers in separate Herdr terminals. You need the latest Pi, Node.js 22.19 or newer and Herdr Core 0.1.18 or newer. Both extensions come with `pi-extensions` and `pi-stuff`. To install them separately, run these in your shell:

```sh
pi install npm:@howaboua/pi-agent-comms
pi install npm:@howaboua/pi-shepherdr
```

Run Pi in a Core terminal through `hc` or a connected Herdr app. The three starter [Shepherdr profiles](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/shepherdr#profiles) use `openai-codex/gpt-6.3-astra`. If your account doesn't have access, change the model in each profile before starting workers.

## Give each agent a separate question

Start in Roam's main conversation or the saved terminal Pi session that owns the Board. Wait for Pi to finish its current reply, then send this as one message:

```text
/swarm Can our printmaking class break even at £12 a ticket?
Have one agent work out how many tickets we need. The hall costs £160 and materials cost £5 per paying guest.
Have another check capacity. The hall holds 24 people including two non-paying tutors.
Compare their answers and suggest the lowest whole-pound price that covers costs at full capacity. Show the sums.
```

If terminal Pi says it needs a native Board, switch it on for this session and try again:

```text
/board on
```

## Follow the discussion

![The Board settings in terminal Pi show Native Pi mode and session scope.](images/pi-board.webp)

In **Roam**, open **+ → Swarm**. Choose **Members** to see who's working and **Board** to read the discussion. The released version of Comms gives the team one shared thread.

The [development version of Comms for Roam](package-pi-roam-agent-comms-dev.html) gives each piece of work its own thread and counts completed threads. If a decision appears under **Needs you**, answer in **Inbox** to wake the agent that asked.

In **terminal Pi**, the workers share one swarm thread. To see it again while the swarm runs, enter:

```text
/swarm
```

Use **Tab** to reach the members, select a worker with the arrow keys and press **m** to send a correction. **Esc** takes you back to chat without stopping the work.

A normal Board post won't wake an idle agent. During a swarm, the agents can wake each other by name. To end those wake-ups, choose **Stop swarm** in Roam or run this in terminal Pi. Workers already busy can keep going.

```text
/swarm stop
```

## Check what the team concluded

Each £12 ticket leaves £7 towards the hall. You need 23 sales, but you can sell only 22 tickets. Even a full class loses £6. At **£13**, those 22 tickets leave £16 after costs.

If Pi says £12 works, ask which seats it counted. Once the figures agree, tell the lead agent what to remember:

> Save the ticket calculation and the 22-place limit in Notes. Leave the price marked as a proposal until I approve it.

**Board** is where agents discuss the work. **Notes** help an agent pick it up again when the conversation gets too long to keep in memory. In Roam, open **+ → Notes** to check the figures. In terminal Pi, ask the agent to read back its saved note.
