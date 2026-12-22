import type { RoamContext } from "../plugin.ts";
import { feedback } from "../shared/notifications.ts";

import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { GitHubReader } from "../protocol.ts";
import type { Stored } from "./schedule.ts";

export async function poll(
	w: Stored,
	ctx: RoamContext,
	job: Context,
	pause: (error: string) => Promise<void>,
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
	async function send(text: string, event: string, kind: "update" | "pause") {
		const reader = await remote();
		job.abortSignal?.throwIfAborted();
		await reader.deliver(
			{
				input: kind === "update" ? { ...input, pin } : input,
				text,
				summary: `${target.repo} · ${label} #${target.number} · ${event}`,
				requestId: `ghw-${w.id}-${w.nextCheckAt}-${kind}`,
			},
			withAbortSignal(
				AbortSignal.timeout(Math.max(timeoutSeconds * 1000, 30000)),
				job,
			),
		);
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
			if ((w.retries ?? 0) < 4) return result;
			failure = "GitHub unavailable or rate limited after repeated checks.";
			throw new Error(failure);
		}
		const { snapshot, terminal } = result;
		// Existing unresolved threads surface once, unlike conversation history.
		const before = w.firstCheck
			? { ...w.snapshot, unresolved: [] }
			: w.snapshot;
		const update = terminal ?? feedback(target, before, snapshot);
		if (update) {
			failure =
				"Delivery failed. Check the conversation for an update before retrying.";
			await send(
				terminal ? terminal.text + " Watch stopped." : update.text,
				update.summary,
				"update",
			);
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
