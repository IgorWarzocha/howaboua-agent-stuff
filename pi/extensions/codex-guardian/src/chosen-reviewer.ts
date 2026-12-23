import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { historyOf, review, type Verdict } from "./shared/review.js";
import type { Reviewer } from "./scope.js";

/** Has the model named in the global rules judge a call. */
export async function reviewWithChosenModel(
	ctx: ExtensionContext,
	{ model: id, provider }: Reviewer,
	call: { readonly tool: string; readonly text: string },
	signal: AbortSignal,
	onReply: (message: AssistantMessage) => void,
): Promise<Verdict> {
	const model = ctx.modelRegistry
		.getAvailable()
		.find((entry) => entry.provider === provider && entry.id === id);
	if (!model)
		return { outcome: "ask", reason: "The checking model isn't available." };
	return review(
		async (prompt, limit) => {
			const reply = await ctx.modelRegistry
				.streamSimple(model, prompt, { signal: limit })
				.result();
			onReply(reply);
			return reply;
		},
		historyOf(ctx.sessionManager.buildSessionProjection().messages),
		call,
		signal,
	);
}
