# Howaboua Codex

OpenAI models with the things Codex does and most clients don't: faster turns, encrypted compaction, Persistent mode, and a look at what's left of your limits.

```sh
pi-roam plugin install npm:@howaboua/pi-roam-codex-provider
```

## Sign in

Add **Howaboua Codex** and choose a sign-in you already have in Roam:

- **OpenAI Codex** uses your ChatGPT subscription.
- **OpenAI** uses the OpenAI API with Codex features on.

Then pick the new **Codex** or **API** entry in the model picker. Rename it if you have several accounts. Roam doesn't copy the sign-in, so manage it where you made it.

**Sign in separately** gives you a second ChatGPT account, an API key, or access to quota and resets.

**Have your own proxy?** Open **Codex for other providers** in Settings and add a model from any provider you already use. It keeps its address and key, and gets the Codex features. Turn on **Responses Lite** only if your proxy supports it.

## Settings

- **Fast mode**: off, priority or ultrafast. The account sets the default for each model family. Faster tiers use more quota.
- **Latest models only**: hides older versions, so you see one Astra, one Sol, one Terra and one Luna. It covers the model picker and what agents can choose for subagents, everywhere you use the account. Chats, subagents and defaults still on an older model stop until you pick another. Off at first.
- **Verbosity**: how wordy answers are. Doesn't change how hard the model thinks.
- **Daybreak**: use your account's Daybreak access. Requests stop if your account doesn't have it for that model.
- **Keep the cache warm**: a small request now and then while you're away, so your next message is quick and cheap. Off at first, because it uses quota.
- **Codex features with the API** and **Codex subagent headers**: leave these on unless something in between trips over them.

### Fast mode for one session

With a ChatGPT subscription, type `/fast` to turn it on or off for the session you’re in. `/fast on`, `/fast off` and `/fast ultrafast` pick directly. It covers every Codex model on that account, counts for subagents too and doesn’t start a turn. A bolt next to the model picker shows while it’s on. Press it to turn it off.

To choose per model, open **Codex Fast mode** in the session’s settings and choose **Override here**. Pick a tier for the account and model family. The next request uses it, including requests from subagents and forks in that session.

You can also set rules in Global or a project. The nearest set wins. **Override here** starts with a copy. **Account default** follows the account again, even if the project chose a different tier.

## Compaction

On a ChatGPT subscription you choose how a long chat is shortened:

- **Roam summary** (default): any model can read it.
- **Codex V2**: an encrypted checkpoint that keeps more, but only Codex can read it.
- **Both**: costs a bit more and works everywhere. **Choose this if you might switch providers.**

**Kept user messages** keeps 8k to 64k tokens of your own older messages word for word.

Stuck with a Codex-only checkpoint? Switch back to Codex, choose **Roam summary** and run `/compact`. With [Comms](../agent-comms), its notes come first unless you turn on its **Normal compaction**.

## Usage and resets

The message box shows what's left of your limits and when they reset. Hide it for yourself under **Usage**, on your ChatGPT account's settings page. API accounts and linked sign-ins have no usage to show. **Codex dashboard** has the details.

**Auto-redeem resets** uses a reset credit 15 minutes before it would expire, even if you have quota left. It's on at first. Change the time or turn it off under **Usage**. It only works while Roam runs, and never tries the same credit twice.

## Persistent mode

On GPT-6.3 Astra, use the infinity button beside the model picker to turn **Persistent** on or off without changing the thinking level. The agent gets a 24-hour budget and can sleep while it waits. A final answer ends the turn. With [PCC](../codex-conversion/) you can also use Persistent on other models.

## Recordings

GPT-6.3 Astra can listen. Dictate to it with [Live Voice](../live-voice), or have it open an audio file with PCC.

## When something's off

Set **Codex diagnostics** to **Status + log** under **Troubleshooting**, then open **Codex log** in the session to see or download recent requests. It holds timings, token counts and errors, never your prompts, keys or files.
