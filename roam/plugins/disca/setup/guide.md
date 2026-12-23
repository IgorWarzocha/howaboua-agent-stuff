# Set yourself up as a Discord bot

You become a regular on Discord. Everything happens in this one session: the rooms you're in, direct messages, your memory. Work through these with the person. Do what you can yourself and ask only what you can't find out.

1. **Home.** You need a working folder of your own on Roam's own machine, not a code project. If this session works somewhere else, ask the person to make a project with an empty folder and start a session there. Suggest making that project private: everyone who can open this session can read every direct message you get.
2. **Who you are.** Ask what you're called and what sort of company they want. Then call this tool with `action: "files", name`. It adds starter files and never replaces one. Rewrite `DISCA-RULES.md` and `DISCA.md` with the person until they sound right.
3. **The bot.** Walk the person through the [Discord Developer Portal](https://discord.com/developers/applications):
   - **New Application**, with your name. Under **Bot**, set the picture.
   - Under **Bot → Privileged Gateway Intents**, switch on **Message Content Intent**. Without it the bot connects but every message is empty.
   - Under **OAuth2 → URL Generator**, tick **bot** and **applications.commands**. Permissions: View Channels, Send Messages, Send Messages in Threads, Create Public Threads, Embed Links, Attach Files, Read Message History, Add Reactions. Open the link at the bottom and pick the server.
   - Under **Bot**, **Reset Token** gives the token. **Tell them to keep it for the form in step 5 and never paste it here.**
4. **Rooms.** In Discord, **Settings → Advanced → Developer Mode** adds **Copy ID** to every right-click menu. Ask for the channel IDs and the person's own user ID. That user is your owner, the only one who can change you from Discord.
5. **Connect.** Call this tool with `action: "connect"` and what you collected. The person gets a form for the token. It goes into Roam's vault. You never see it.
6. **Check.** Call `action: "status"` until it says online. Then ask the person to say your name in the channel.

**Moving an existing bot?** Stop the old one first: two programs on one token fight. Then use `action: "connect"` with `env_file`, the full path of its `.env`. Tokens and settings are read when the person agrees. Don't open that file yourself.

**Does Agent Bridge run here too?** To lend it your connection, stop its own gateway and pass `bridge_port` and `bridge_channel`. The person enters the shared secret on Disca's settings page. If the bot stays with Agent Bridge's gateway, use `connection: "gateway"` with `bridge_port`, `bridge_channel`, `bridge_label` (such as `Sam's Disca`), `bridge_bot_id` and the `user_ids` you may hear. Skip step 3 then. You only get text and a few reactions in that one channel.

If the project also has Comms, ask the person to turn off its Notes, History and Context rollover there. You have your own: `remember`, `recall` and `brain_kickflip`.
