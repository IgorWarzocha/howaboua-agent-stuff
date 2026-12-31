# Choose which models a provider offers in Roam

**Proposal for Roam.** Checked in 1.12.0.

## What happens

Search for GPT-4o in the chat picker. One API account can offer GPT-4o, GPT-4o (2024-08-06) and GPT-4o (2024-11-20) side by side. I want to keep the account and offer just GPT-4o.

Agents have a list too. Ask one to list the chat models it can use matching GPT-4o. The provider tool returns matching models grouped by account. An agent can also start a subagent with a model ID it already knows, without searching first.

## What we'd like

In each provider's Models settings, let the owner choose between all models (the current default) and only the ones they select. In the second mode, new models should stay off until selected.

If I turn off a dated snapshot, it should disappear from both the picker and the agent's results. Try starting a subagent with that snapshot's exact ID. Roam should refuse before sending a request to the provider and say which model is unavailable. The same check should catch a saved default that still names it.

## Where

Under `apps/roam/plugins/`, see `providers/model-picker.tsx` for the picker, `providers/session-models.ts` for the providers available to a session and `subagents/tool.ts` for explicit model choices. `providers/held-provider.ts` checks whether the provider still offers the requested model before sending.

## What we do meanwhile

Search narrows the list for one choice. Removing an agent's Use permission cuts off the whole account. Neither lets us disable just the snapshots.
