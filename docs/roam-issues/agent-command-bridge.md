# Let a chat accept commands from selected agents

**Proposal for Roam.** Checked in 1.12.0.

## What happens

An agent sends `/persistent check the build` through Agent to agent. The other chat receives those words as a message. Its worker can't tell whether the sender could start a conversation or only had permission to reply once.

## How to see it

Stub the target's `OpenHarness.submit` to record inputs without starting work. In separate fixtures, send the same text through `brokerMethods` and `SessionControl` with the same caller and request ID. Try an open inbox on the same network, then a different network with one reply grant. Both produce identical inputs. Without the grant, the second send fails before reaching the worker.

## Where

Under `apps/roam/plugins/`, `agent-to-agent/broker.ts` checks access in `decided()` and calls `SessionControl.send` as the server. `sessions/session-control.ts` submits directly, skipping `SlashRewrites`. By the time `send` returns, `harness/runtime.ts` has already submitted the input and an idle chat has started its run.

## What we'd like

One optional hook after the broker authorises a new message, before delivery. Give it the verified sender, target, request ID and input. Let it pass the message through, refuse it or handle it once. Keep duplicate detection and reply grants in the broker. Replies stay plain text.

The target must opt in and authorise that sender for that command. Permission to send a message alone must never change a setting.

## Meanwhile

Our Persistent plugins recognise `/persistent <task>` in an agent's message or reply before the model sees it. This only affects the run that receives it. The chat's setting stays unchanged. Commands that need to distinguish a reply from a new message still need the hook.
