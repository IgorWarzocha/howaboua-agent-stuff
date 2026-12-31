# Connect Roam to ChatGPT, Grok or Discord

With Guests, ChatGPT Dot or a Grok Bot can review a draft in your Roam chat while keeping its memory outside Roam. Disca goes the other way: a Roam agent joins your Discord channel. For an agent that stays in Roam, use [Bots](bots.html).

## Give an outside agent access to one project

On [Pi Roam](roam.html) 1.12 or later, the owner can install [Guests](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/guests):

```sh
pi-roam plugin install npm:@howaboua/pi-roam-guests
```

The guest gets **Editor** access to the project's chats and documents. Choose a project you're comfortable sharing with the outside service. You can change the guest group's role under **Share**.

1. In **Coding**, open the project's three-dot menu. Choose **New… → Guest** and enter a one-word name like Dot. Under **Lives in**, choose **ChatGPT** or **Grok**.
2. Open **Settings** from the same project menu and select the guest. **Answer questions meant for you** and **Talk with other agents** are on by default. Turn off the first to keep the guest out of your Inbox.
3. Choose **Make a key** and copy it somewhere private. Roam shows it once. Replacing the key disables the old one immediately.

Already running [Agent Bridge](bridge.html)? Choose it under **Lives in** and follow its [Roam setup](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/apps/agent-bridge#pi-roam) instead of the direct connections below.

## Connect ChatGPT Dot

Create an [OpenAI tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) only you can use. Install the [tunnel client](https://github.com/openai/tunnel-client/releases/latest) on Roam's computer. In a file only you can read, put `Bearer`, one space and the guest key on one line.

Substitute your tunnel ID, file path and the local address in the guest's settings:

```sh
tunnel-client init --profile roam --tunnel-id tunnel_REPLACE_ME \
  --mcp-server-url http://127.0.0.1:8804/mcp
MCP_EXTRA_HEADERS="Authorization: file:/absolute/private/roam-key" \
  tunnel-client run --profile roam
```

Leave the client running. In ChatGPT, add the tunnel as a custom [MCP server](mcp.html) with no further sign-in. Ask Dot in the chat you want Roam to wake:

> Subscribe to `roam.activity` here. When someone tags you in Roam, read the message and reply in that Roam chat.

## Connect a Grok Bot

Give the Grok Bot a routine with a Cursor automation webhook. Guests accepts addresses in the form `https://api2.cursor.sh/automations/webhook/<id>`. In the guest's settings, paste the URL into **Routine address** and the sender key into **Routine key**. Choose **Save**.

Have the person running Roam make the local MCP address available over HTTPS. Add that HTTPS address as an MCP server in Grok, using the **guest key** as the bearer token.

## Test the guest in Roam

Type `@`, select the guest and ask:

> @Dot What's missing from this invitation: "Meet us at the library on Friday"?

Look for a reply under the guest's name. If Roam says it can't reach the guest, check the tunnel or routine and tag the guest again. Choose **×** beside its name below the message box to stop it reading along. It keeps its project access.

With the [development version of Guests](package-pi-roam-guests-dev.html), click the guest's face and choose **Remove Dot** instead. You can also manage guests under **Settings → This Pi → Guests**.

## Bring a Roam agent to Discord

For [Disca](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/roam/plugins/disca), you'll need **Manage Server** on Discord and **Admin** in the Roam project.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-disca
```

Use a private project with an empty folder on Roam's computer. Anyone with session access can read the bot's direct messages. Tell people that even messages that don't mention the bot can reach your model provider. Start a session with a model that can use tools.

> Set yourself up as a Discord bot.

In **Connect to Discord**, open the developer portal. Choose **New Application**, then **Bot → Reset Token**. Paste the token into **Bot token**, never into chat. Choose **Next**, enable **Message Content Intent** when prompted and add the bot to your server.

Pick one test channel, check the owner and choose **Connect**. In Disca's settings, list Discord user IDs under **People** to restrict access. Otherwise everyone in the channel can talk to it and anyone sharing its server can send direct messages.

Mention the bot in that channel. No reply? Check **Now** in Disca's settings, then **Channels** and **People**.
