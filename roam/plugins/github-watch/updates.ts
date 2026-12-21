import type { Snapshot, Target } from "./feedback.ts";

import {
	type Ctx,
	type Context,
	type PiRoamPrincipal,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { GitHubReader } from "./protocol.ts";
import type { Stored } from "./schedule.ts";

export async function poll(
	w: Stored,
	ctx: Ctx<PiRoamPrincipal>,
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
				summary: `GitHub Watch · ${target.repo} · ${label} #${target.number} · ${event}`,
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
		const text = terminal
			? terminal.text + " Watch stopped."
			: feedback(target, before, snapshot);
		if (text) {
			failure =
				"Delivery failed. Check the conversation for an update before retrying.";
			const event = terminal?.summary ?? updateSummary(before, snapshot);
			await send(text, event, "update");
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

function changes(
	before: Snapshot["conversation"],
	after: Snapshot["conversation"],
) {
	const versions = new Map(before.map((item) => [item.id, item.version]));
	return after.filter((item) => versions.get(item.id) !== item.version).length;
}

function updateSummary(before: Snapshot, after: Snapshot) {
	const updates = [];
	if (before.headSha !== after.headSha) updates.push("PR updated");
	if (changes(before.conversation, after.conversation))
		updates.push("New feedback");
	const count = after.unresolved.length;
	if (count)
		updates.push(
			count + (count === 1 ? " open review thread" : " open review threads"),
		);
	return updates.join(" · ");
}

function feedback(target: Target, before: Snapshot, after: Snapshot) {
	const count = changes(before.conversation, after.conversation);
	const head = before.headSha !== after.headSha;
	if (!count && !head && !changes(before.unresolved, after.unresolved)) return;
	const lines = [`GitHub watch: ${target.url}`];
	if (head) lines.push(`PR head: ${before.headSha} → ${after.headSha}`);
	if (count) lines.push(`${count} conversation or review update(s).`);
	if (target.kind === "pr") {
		const pending = after.unresolved;
		lines.push(`${pending.length} unresolved review thread(s).`);
		lines.push(...pending.slice(0, 8).map((item) => item.url));
		if (pending.length > 8)
			lines.push(
				`${pending.length - 8} more. Paginate reviewThreads and comments with gh api graphql.`,
			);
	}
	lines.push(
		"Read details with gh. Assess feedback against scope. Verify the posting account before replying with a fix or rationale.",
	);
	if (target.kind === "pr")
		lines.push("Resolve addressed threads only after completing the work.");
	return lines.join("\n");
}
