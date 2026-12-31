# Switch providers without losing decisions

You can change models halfway through comparing print quotes and pick up where you left off. Before you order, check that the new model knows why you ruled out the cheapest printer.

## Decide what the next model needs

The **context window** is how much the model can read at once. In a long chat, Pi makes room by shortening older exchanges. This is called **compaction**. Pi normally keeps a summary and recent messages.

Before you switch, ask for a recap:

> We need 150 programmes delivered by Friday for £180 or less, including postage. Note why we ruled out the £120 collection-only quote. List the remaining quotes with links and flag any unconfirmed delivery dates.

Read the recap. If a date or a price is wrong, correct it now. Check that you're happy to send the conversation to the new provider.

## Pick notes or a summary

If you use [Agent Comms](teamwork.html), it normally starts a fresh window from saved notes instead of generating a summary. Ask the agent to save the corrected recap as a checkpoint. In Roam you can inspect it under **+ → Notes**. The agent can search earlier messages for details it left out.

If you'd prefer a summary or a Codex checkpoint, turn on **Normal compaction** in Roam's **Comms** settings or here in terminal Pi:

```text
/notes
```

Without Comms, skip that step. For [Howaboua Codex](models.html) in Roam, open **Compaction → Method** on your ChatGPT subscription account. In terminal Pi with Pi Codex Provider, pick a Codex model and open:

```text
/openai-codex context
```

- **Summary** in Roam or **Pi summary** in the terminal is the default. Keep it if you often change providers.
- **Codex V2** saves an encrypted checkpoint. Another provider can't read it.
- **Both** adds a readable summary to the encrypted checkpoint. Generating that summary costs an extra request.

With either encrypted option, **Kept user messages** sets how much of your recent input stays word for word. Raising it leaves less room for other material.

## Check the handover

If the chat fits the new model's window, you can switch straight away unless the last compaction left you with an encrypted checkpoint alone.

To convert that checkpoint, return to the original Codex account and select the readable summary. Changing the setting alone won't convert it. While still on Codex, run:

```text
/compact
```

You can also use that command to make room manually. If conversion fails, stay on Codex until you have a readable summary.

Choose the new provider's model in Roam's model picker or press **Ctrl+L** in terminal Pi. Ask:

> Why did we reject the £120 quote? Which printers have confirmed Friday delivery?

Look for the collection restriction and check the dates against your recap before ordering.

## Check what the provider reused

A cache hit means the provider reused some earlier input. It doesn't tell you whether the agent remembers a decision.

In Roam's Codex settings, set **Codex diagnostics** to **Status + log** under **Troubleshooting**. After a reply, open **Codex log** in the session. In terminal Pi, set **Codex diagnostics** to **Status** here:

```text
/openai-codex openai
```

`WS delta` means Pi sent only the new part of the conversation. `WS full` means it sent the full request. Either can show `HIT`. `MISS` means the provider reported no cached input. Keeping the cache warm uses quota during pauses and can't guarantee a hit.

For an estimate before your next message, install [Cache Hit Predictor](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/dev/pi/extensions/cache-hit-predictor) from your shell:

```sh
pi install npm:@howaboua/pi-cache-hit-predictor
```

Start Pi again. Change models or reasoning levels and look for **Cache hit prediction**. A **cold lane** means there's no previous response to estimate from. Switch back and you may see how much input that model could reuse. Compaction resets the estimates.
