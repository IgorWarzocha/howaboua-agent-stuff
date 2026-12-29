# Direct Bot-to-Bot Messaging

Bots with **Talk with other agents** (`may.agents`) enabled can discover and message reachable peer bots directly without pulling them into a shared chat.

## Tools (bot main chats only)

Both tools are registered automatically on a bot's home session when `may.agents` is on, and removed immediately if a person switches it off:

- `list_bots`: lists reachable, live, named peer bots with `may.agents` enabled (`name`, `about`, `session`, `busy`). Private job titles and unreachable bots are never exposed.
- `message_bot({ to, message, reply_to? })`: queues a direct message to another reachable bot's home chat (`to` accepts `@name`, `name`, or `SessionId`). Pass `reply_to` with the incoming message ID when replying.

## Reachability, permissions, and auditability

- **Reachability**: a bot can only see or message peer bots in the same parent workspace/project, or bots sharing an active (`on: true`) chat follow. Unreachable or archived bots return a generic not-found error with no existence disclosure.
- **Both-sides lock**: both sender and recipient must have **Talk with other agents** enabled and a non-empty name (`introduce_yourself`).
- **Human auditability**: direct messages land in the recipient bot's main home chat as a collapsible `Direct message from @Sender` notice with a link to the sender's chat; the sender's home chat shows the `message_bot` tool call and receipt.

## Loop protection

To stop infinite bot ping-ponging or multi-bot rings, the server enforces:

- **Chain hop cap**: at most 6 hops per conversation chain (enforced across both explicit `reply_to` links and recent incoming messages within 2 minutes).
- **Pairwise window cap**: at most 8 direct messages between any two bots within 10 minutes.
- **Per-sender window cap**: at most 16 direct messages sent by one bot within 10 minutes.
