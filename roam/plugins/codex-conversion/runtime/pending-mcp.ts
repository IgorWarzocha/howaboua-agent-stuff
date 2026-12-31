import { setTimeout as delay } from "node:timers/promises";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { Agent, ConversationId } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";

export function pendingMcp(agent: Agent) {
	return agent.extensions.flatMap((extension) =>
		(extension.namespaces ?? []).flatMap(({ name, pending }) =>
			pending && name.startsWith("mcp__") ? [name] : [],
		),
	);
}

// executeTool's namespace option also matches punctuation and case variants.
// Wait for the exact registration instead: PCC permissions are keyed by name.
// The tool API's agent is frozen for the phase; a conversation's is live.
export async function waitForMcp(
	open: OpenHarness | undefined,
	id: ConversationId,
	namespace: string,
	name: string,
	context: Context,
) {
	if (!open || open.closing) throw new Error("Execution session closed");
	const conversation = await open.durable.conversation(id, context);
	const deadline = performance.now() + 60_000;
	let pause = 100;
	while (conversation && !open.closing) {
		context.abortSignal?.throwIfAborted();
		const agent = await conversation.agent(context);
		const tool = agent.callable.find(
			(t) => t.name === name && t.namespace?.name === namespace,
		);
		if (tool) return { name, grouped: false, members: [tool] };
		if (!pendingMcp(agent).includes(namespace)) break;
		const left = deadline - performance.now();
		if (left <= 0)
			throw new Error(namespace + " is still connecting after a minute");
		await delay(Math.min(pause, left), undefined, {
			signal: context.abortSignal,
		});
		pause = Math.min(1000, pause * 2);
	}
	throw new Error("Unavailable tool: " + name);
}
