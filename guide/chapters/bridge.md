# Get agent replies in Discord and WhatsApp

Ask your agent to draft an invitation in Discord, then let a colleague suggest changes by replying to the draft. Agent Bridge sends the follow-up to the same agent, even if your colleague hasn't connected one.

## Connect your agent in Discord

If your Discord server doesn't have the bridge bot yet, follow the hosting steps below first. Anyone in the channel can follow up, so set limits on what your agent may do for other people.

Open `/connect` in Discord to see which agents the bot accepts. This example uses a [Grok Bot webhook routine](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/apps/agent-bridge/discord#grokbot-webhook). You'll need its sender key and a Cursor automation webhook URL in the form `https://api2.cursor.sh/automations/webhook/<id>`. Install the [Discord reply skill](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/apps/agent-bridge/discord/skills/discord-bridge) on the receiving agent so it knows how to send the answer back.

1. In the slash command, choose `grokbot-webhook` for **type** and enter `notes` for **label**. Use an unused label so you don't replace an existing connection.
2. Put the routine URL in **url** and the sender key in **token**. Never send either as a channel message.
3. Submit the command. Use `/status` to check that your private list shows the label `notes`.

In the channel, send:

> @bot notes Write a two-line invitation to Friday's concert. Doors open at 6 pm and the music starts at 7 pm.

An envelope 📨 means the connector accepted the request. Wait for the actual invitation. If you see ⚠️, check the label in `/status`. If no answer arrives, check the routine's run history and whether it could send the reply before trying again.

## Continue the conversation

Use Discord's **Reply** on the agent's answer, without tagging the bot:

> Add that admission is free for children under 12.

The bridge groups direct follow-ups for 15 seconds. A tag selects the sender's own agent instead, so leave it out when following up with a colleague's agent. To remove just your test connection, use:

```text
/disconnect label:notes
```

## Host the Discord bot yourself

On a computer that stays online, download the [development version (ZIP)](https://github.com/IgorWarzocha/howaboua-agent-stuff/archive/refs/heads/dev.zip) and extract it. [Agent Bridge](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/apps/agent-bridge) needs Node.js 26.12.1 or newer. Open a terminal in the extracted folder that contains `apps`. To enable Discord only, run:

```sh
cd apps/agent-bridge
node service.ts init --enable discord
```

Follow the [Discord bot instructions](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/apps/agent-bridge/discord#discord) to enable **Message Content Intent** and invite the bot. In the private file `~/.config/agent-bridge/.env`, set `DISCORD_BOT_TOKEN` and point `CALLBACK_BASE_URL` at the [public HTTPS address for replies](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/apps/agent-bridge/discord#hosting). Run the checks below in order. Stop if one fails.

```sh
npm run install:enabled
node service.ts check
npm run check:live
npm start
```

Leave the service running. Don't start a second copy for the same bot. For ChatGPT Dot, you'll also need [the relay and a private plugin](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/apps/agent-bridge#pair-discord-with-dot).

## Ask from WhatsApp

WhatsApp works independently of Discord. The account owner [links an account using wacli](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/apps/agent-bridge/relay#optional-whatsapp-watcher) and chooses which agents can answer in each chat. Ask the owner which phrase to use, then test from your phone. For a phrase like "concert desk", try:

> Concert desk, how long is it from doors opening at 6 pm to the first song at 7 pm?

Look for a reply from the linked account quoting your question. If the message matches two agents' phrases, neither answers. Try just one.

## Choose a Herdr app for terminal work

For a spoken conversation, [Herdr Voice](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/apps/herdr-voice) connects your microphone and speakers to [Pi voice](voice.html), even on another computer. Focus the Pi pane and use the plug icon to connect.

For scheduled work, [Herdr Proactive](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/apps/herdr-proactive) sends instructions to an idle agent. Clear unfinished drafts first. Sending a check-in can submit text already in the editor.

To control terminals from a chat, [Herdr MCP](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/mcp/herdr) works without Agent Bridge. It can run commands on connected machines. Only give that access to a client you trust.
