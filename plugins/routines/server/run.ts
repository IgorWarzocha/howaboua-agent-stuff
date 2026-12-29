import { reportError, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { author } from "../author.ts";
import { type Outcome, type Routine, Runner } from "../contract.ts";
import type { FeedBridgeService } from "../shared/roam-feed-actors/bridge.ts";
import type { RoamContext } from "../plugin.ts";
import { failed } from "../tool-copy.ts";

const MAX_REPORTS = 3;

/** Alert the owning agent once per failure streak, even for a one-shot. */
export function runRoutine(
	routine: Routine,
	slot: string,
	failures: number,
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
		const { outcome, runner } = await attempt(routine, request, root, event);
		const explicitFeed =
			outcome.feedText !== undefined || outcome.feedCard !== undefined;
		const shouldPublishFeed =
			explicitFeed ||
			(routine.feed && outcome.ending === "post" && outcome.postTo !== "chat");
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
		if (outcome.ending === "failed" && failures === 0) {
			try {
				const text = failed(name, outcome.text);
				const requestId = request + ":failed";
				// A failed connection goes straight to the fallback, without waiting for the same worker again.
				if (
					await runner
						?.steerAlert({ name, text, request: requestId }, root)
						.catch(() => false)
				)
					return outcome;
				const control = await root.get(SessionControl, { session });
				await control.send(
					{
						text,
						author: author(name),
						requestId,
						whenBusy: "followUp",
					},
					root,
				);
			} catch (error) {
				root.abortSignal?.throwIfAborted();
				reportError(`routines: failure alert failed for ${name}`, error, root);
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
		const outcome = await runner.run(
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
		return { outcome, runner };
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		const outcome: Outcome = {
			ending: "failed",
			text: error instanceof Error ? error.message : String(error),
		};
		return { outcome };
	}
}
