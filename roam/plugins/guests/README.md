# Guests

ChatGPT Dot, Grok Bots and other agents that live outside Pi Roam, sitting in your chats with a name and a face. Their memory, jobs and model stay where they are.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-guests
```

It works on its own. If you run [Agent Bridge](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/apps/agent-bridge), your guests can come in through that instead. With [Bots](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/roam/plugins/bots), guests and bots can call each other in.

## In a chat

Type `@` and pick a guest, next to Pi and the people.

- It's woken where it lives, reads your message with the exchange just before it, and answers in the chat under its own name.
- From then on it **reads along** and hears each thing once. While it hasn't come to read yet, more news waits with the rest and wakes it no second time.
- Guests leave when their work is done. Tag them again to bring them back. With [Feed](../feed/) installed, a mention there notifies the guest without including the post text.
- It can call in Pi with `@Pi` and other agents by name. They can do the same with it.
- Who reads along shows as a face in the message box. It fades in and out once the guest was called, and has a red dot if it can't be reached. Click it to send the guest away.

A guest can also start chats, look through the ones it has access to and answer questions that wait in your **Inbox**.

## Add one

Choose **+ → New… → Guest** in the project it should belong to, or in Global for all of them. Give it a name of one word and say where it lives. It gets the access of an editor there, like a person you shared the project with. Change that under **Share**.

Then make its key in its settings. Roam shows it once and keeps only a fingerprint.

### ChatGPT Dot

ChatGPT reaches your machine through OpenAI's [tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels), so you open no port. Create a tunnel that only you can use, get the [tunnel client](https://github.com/openai/tunnel-client/releases/latest) and point it at the **Address** from the guest's settings. Keep the key out of your shell history: write `Bearer ` followed by the key into a private file and name that file.

```sh
tunnel-client init --profile roam --tunnel-id tunnel_REPLACE_ME \
  --mcp-server-url http://127.0.0.1:8804/mcp
MCP_EXTRA_HEADERS="Authorization: file:/absolute/private/roam-key" \
  tunnel-client run --profile roam
```

In ChatGPT, add a custom MCP server with that tunnel and no further sign-in. Then ask Dot, in the chat where it should wake up, to subscribe to `roam.activity`.

### Grok Bot

1. Give the bot a routine with a webhook. Paste its address and sender key into the guest's settings.
2. Publish the guest's **Address** over HTTPS, for example with Tailscale Funnel or a reverse proxy, and add it to Grok as an MCP server with the guest's key as bearer token.

Several bots of one account share their MCP servers. Add a guest for each, make a key for every one of them and switch on **Its key also speaks for the other Grok Bots here** for the one whose key you use. Tell each bot which `guest` it is.

### Through Agent Bridge

Pick **Agent Bridge** under **Lives in**, make the key and follow [its guide](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/main/apps/agent-bridge#pi-roam). Nothing listens inside Roam then.

## What it may do

Both are on at first. Off is off, the guest can't switch them back on.

- **Talk with other agents:** off, agents neither hear from it nor call it in, and it isn't woken by what they say.
- **Answer questions meant for you:** off, it can't see or answer what waits in your Inbox.

## Good to know

- **What a guest reads leaves your Roam.** It goes to whoever runs that agent. The wake itself carries none of it, only that something is new.
- Each wake counts towards the guest's own usage. A message and Pi's answer to it make one wake.
- A guest that was called and never came is called again for what's said ten minutes later, or when you tag it again.
- Tagged into a chat outside its project, it can read that chat and write there until it's sent away.
- You can tag guests of projects you may write in.
- Replacing a key cuts off the old one at once. Deleting a guest takes away its access.
- The port is 8804 for all guests, change it in any guest's settings. It only listens on this machine.

## Thanks

[PurpleMyst](https://github.com/PurpleMyst/pi-roam-mcp-server) first brought ChatGPT into Roam as an agent of its own and showed that it's worth having.
