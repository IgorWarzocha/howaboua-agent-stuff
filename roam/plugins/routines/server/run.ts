import { reportError, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { type Outcome, type Routine, Runner } from "../contract.ts";
import type { FeedBridgeService } from "../shared/roam-feed-actors/bridge.ts";
import type { RoamContext } from "../plugin.ts";

const MAX_REPORTS = 3;

export function runRoutine(
	routine: Routine,
	slot: string,
	runtime: ServerRuntime,
	ctx: RoamContext,
	getFeedBridge?: () => FeedBridgeService | undefined,
	event?: string,
): Promise<Outcome | "gone"> {
	return runtime.host.root(async (root) => {
		const { session, name } = routine;
		const things = await root.get(Things, {});
		const [state] = await things.archivedOf(
			// A session is a workspace with the same id.
			{ workspaces: [session as unknown as WorkspaceId] },
			root,
		);
		if (!state) return "gone";
		if (state.archived)
			return { ending: "quiet", text: "Skipped: the session is archived" };
		const request = `routine:${routine.id}:${slot}`;
		const outcome = await attempt(routine, request, root, event);
		const explicitFeed =
			outcome.feedText !== undefined || outcome.feedCard !== undefined;
		const shouldPublishFeed =
			outcome.postTo !== "chat" &&
			(explicitFeed || (routine.feed && outcome.ending === "post"));
		if (shouldPublishFeed) {
			const feedText =
				outcome.feedText ?? (outcome.feedCard ? "" : outcome.text);
			try {
				const bridge = getFeedBridge?.();
				if (!bridge && explicitFeed) throw new Error("Feed is unavailable");
				if (bridge) {
					const slug =
						name
							.toLowerCase()
							.replace(/[^a-z0-9-]+/g, "-")
							.replace(/^-+|-+$/g, "")
							.slice(0, 24) || routine.id.slice(0, 24);
					await bridge.publish(
						{
							requestId: `${request}:feed`,
							authorKind: "routine",
							authorId: `routine:${routine.id}`,
							authorHandle: `routine-${slug}`,
							authorName: name,
							authorAbout: `Routine (${routine.schedule})`,
							sourceSession: session,
							workspace: session as unknown as WorkspaceId,
							text: feedText,
							...(outcome.feedCard ? { card: outcome.feedCard } : {}),
							links: [
								{
									kind: "session",
									label: name,
									session,
									workspace: session as unknown as WorkspaceId,
								},
								...(outcome.feedLinks ?? []).map((link) => ({
									kind: "url" as const,
									label: link.label,
									url: link.url,
								})),
							],
						},
						root,
					);
				}
			} catch (error) {
				root.abortSignal?.throwIfAborted();
				reportError(`routines: feed publish failed for ${name}`, error, root);
				// Only explicit posts need a notice. Mirrors already reached chat.
				if (explicitFeed) {
					try {
						const runner = await root.get(Runner, { session });
						await runner.feedFailed(
							{ name, request: `${request}:feed-failed` },
							root,
						);
					} catch (noticeError) {
						root.abortSignal?.throwIfAborted();
						reportError(
							`routines: feed notice failed for ${name}`,
							noticeError,
							root,
						);
					}
					return {
						ending: "failed",
						text: `Feed publish failed: ${error instanceof Error ? error.message : String(error)}`,
						...(outcome.cost ? { cost: outcome.cost } : {}),
					};
				}
			}
		}
		return outcome;
	}, ctx);
}

async function attempt(
	{ session, recent, ...routine }: Routine,
	request: string,
	root: RoamContext,
	event?: string,
) {
	const { conversation, inChat, memory, name, prompt, script, tool } = routine;
	try {
		const runner = await root.get(Runner, { session });
		return await runner.run(
			{
				name,
				script,
				memory,
				tool,
				conversation,
				prompt,
				inChat,
				reports: recent
					.filter(({ ending }) => ending === "post")
					.slice(0, MAX_REPORTS)
					.map(({ text }) => text),
				request,
				...(event === undefined ? {} : { event }),
			},
			root,
		);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		const outcome: Outcome = {
			ending: "failed",
			text: error instanceof Error ? error.message : String(error),
		};
		return outcome;
	}
}
