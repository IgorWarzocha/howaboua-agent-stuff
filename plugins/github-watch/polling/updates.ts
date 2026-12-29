import type { FeedBridgeService } from "../shared/roam-feed-actors/bridge.ts";
import type { RoutineEventsService } from "../shared/roam-routines/events.ts";
import type { RoamContext } from "../plugin.ts";
import { retryDelay } from "../shared/retries.ts";
import { changes, feedback } from "../shared/notifications.ts";

import {
	type Context,
	reportError,
	withAbortSignal,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { watchGuidance } from "../shared/tool-copy.ts";
import { GitHubReader } from "../protocol.ts";
import type { Stored } from "./schedule.ts";

export type FeedHook = {
	readonly bridge: () => FeedBridgeService | undefined;
	readonly postToFeed: (w: Stored, ctx: RoamContext) => Promise<boolean>;
};

export type EventHook = {
	readonly routines: () => RoutineEventsService | undefined;
};

export async function poll(
	w: Stored,
	ctx: RoamContext,
	job: Context,
	pause: (error: string) => Promise<void>,
	feed?: FeedHook,
	events?: EventHook,
) {
	const { session, conversation, host, settings, target, pin, timeoutSeconds } =
		w;
	const input = {
		conversation,
		settings,
		host,
		timeoutSeconds,
		thread: target.url,
	};
	const remote = () =>
		ctx.get(GitHubReader, { session }, { readyTimeout: 30000 });
	const label =
		target.kind === "pr" ? "PR" : target.kind === "issue" ? "Issue" : "Run";
	async function send(
		text: string,
		event: string,
		kind: "update" | "pause" | "quota",
		agentText = text,
		eventPayload?: Readonly<Record<string, unknown>>,
	) {
		const reader = await remote();
		job.abortSignal?.throwIfAborted();
		const summary = `${target.repo} · ${label} #${target.number} · ${event}`;
		const requestId = `ghw-${w.id}-${w.nextCheckAt}-${kind}`;
		let handledByRoutine = false;
		if (kind === "update" && events) {
			const routineEvents = events.routines();
			if (routineEvents) {
				try {
					const emitted = await routineEvents.emit(
						{
							source: "github-watch",
							topic: `github:${target.repo}#${target.number}`,
							session,
							dedupeKey: `ghw:${w.id}:${w.nextCheckAt}:${kind}`,
							summary,
							payload: {
								repo: target.repo,
								kind: target.kind,
								number: target.number,
								url: target.url,
								event,
								summary,
								text,
								...(eventPayload ?? {}),
							},
						},
						withAbortSignal(AbortSignal.timeout(10_000), job),
					);
					job.abortSignal?.throwIfAborted();
					handledByRoutine = emitted.matched > 0;
				} catch (error) {
					job.abortSignal?.throwIfAborted();
					reportError("github-watch: routine event emit failed", error, job);
				}
			}
		}
		await reader.deliver(
			{
				input: kind !== "pause" ? { ...input, pin } : input,
				text: agentText,
				...((kind === "quota" || handledByRoutine) && {
					noticeOnly: true as const,
				}),
				summary,
				requestId,
			},
			withAbortSignal(
				AbortSignal.timeout(Math.max(timeoutSeconds * 1000, 30000)),
				job,
			),
		);
		if (kind === "update" && feed) {
			const bridge = feed.bridge();
			if (bridge) {
				try {
					const enabled = await feed.postToFeed(w, ctx);
					job.abortSignal?.throwIfAborted();
					if (enabled) {
						const slug =
							target.repo
								.toLowerCase()
								.replace(/[^a-z0-9-]+/g, "-")
								.replace(/^-+|-+$/g, "")
								.slice(0, 29) || "repo";
						const detail = text.trim();
						const feedText = detail
							? `${summary}\n\n${detail}\n\n#github`
							: `${summary}\n\n#github`;
						await bridge.publish(
							{
								requestId: `ghw:${w.id}:${w.nextCheckAt}:${kind}`,
								authorKind: "github",
								authorId: `github:${target.repo.toLowerCase()}`,
								authorHandle: `gh-${slug}`,
								authorName: target.repo,
								authorAbout: `GitHub Watch (${target.repo})`,
								sourceSession: session,
								workspace: session as unknown as WorkspaceId,
								text: feedText,
								links: [
									{
										kind: "url",
										label: `${target.repo} ${label} #${target.number}`,
										url: target.url,
									},
								],
							},
							withAbortSignal(AbortSignal.timeout(10_000), job),
						);
					}
				} catch (error) {
					job.abortSignal?.throwIfAborted();
					reportError("github-watch: feed publish failed", error, job);
				}
			}
		}
	}
	let failure =
		"Check failed. Verify the original machine, Work grant, gh account and repository access.";
	try {
		const reader = await remote();
		const read = withAbortSignal(
			AbortSignal.timeout(Math.max(timeoutSeconds * 4000, 60000)),
			job,
		);
		const result = await reader.check({ ...input, pin }, read);
		job.abortSignal?.throwIfAborted();
		if ("retry" in result) {
			const retry = retryDelay(w.retries ?? 0);
			if (retry !== undefined) return { retry };
			failure = "GitHub unavailable or rate limited after repeated checks.";
			throw new Error(failure);
		}
		const { snapshot, terminal } = result;
		// Existing unresolved threads surface once, unlike conversation history.
		const before = w.firstCheck
			? { ...w.snapshot, unresolved: [] }
			: w.snapshot;
		const update = terminal ?? feedback(target, before, snapshot);
		const previous = before.reviewQuota;
		const quota =
			previous !== true && changes(previous || [], snapshot.reviewQuota) > 0;
		if (update || quota) {
			failure =
				"Delivery failed. Check the conversation for an update before retrying.";
			const warning = "Review bot quota reached";
			if (update)
				await send(
					terminal ? terminal.text + " Watch stopped." : update.text,
					quota ? update.summary + " · " + warning : update.summary,
					"update",
					terminal ? undefined : update.text + watchGuidance(target.url),
					{
						terminal: !!terminal,
						headSha: snapshot.headSha,
						...(snapshot.ci ? { ci: snapshot.ci } : {}),
						unresolved: snapshot.unresolved.length,
						reviewQuota: quota,
					},
				);
			else await send("", warning, "quota");
		}
		return { snapshot, done: !!terminal };
	} catch {
		job.abortSignal?.throwIfAborted();
		const error = failure + " Watch the URL again to resume.";
		await pause(error);
		try {
			await send(
				"GitHub watch paused: " + target.url + ". " + error,
				"Watch paused",
				"pause",
			);
		} catch {
			job.abortSignal?.throwIfAborted();
			await pause(error + " Pause notification could not be delivered.");
		}
		return;
	}
}
