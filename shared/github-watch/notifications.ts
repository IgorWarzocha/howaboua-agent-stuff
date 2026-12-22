import type { Snapshot } from "./feedback.ts";
import { ghRepository, type Target } from "./targets.ts";

export function changes(
	before: Snapshot["conversation"],
	after: Snapshot["conversation"],
) {
	const versions = new Map(before.map((item) => [item.id, item.version]));
	return after.filter((item) => versions.get(item.id) !== item.version).length;
}

type Feedback = Pick<Snapshot, "conversation" | "headSha" | "unresolved">;

export function feedback(target: Target, before: Feedback, after: Feedback) {
	const count = changes(before.conversation, after.conversation);
	const head = before.headSha !== after.headSha;
	if (!count && !head && !changes(before.unresolved, after.unresolved)) return;
	const updates = [];
	if (head) updates.push("PR updated");
	if (count) updates.push("New feedback");
	const open = after.unresolved.length;
	if (open)
		updates.push(
			open + (open === 1 ? " open review thread" : " open review threads"),
		);
	const repo = ghRepository(target);
	const parts = [`GitHub watch: ${target.url}.`];
	if (head)
		parts.push(
			`PR head: ${before.headSha} → ${after.headSha}. Diff: gh pr diff ${target.number} --repo ${repo}`,
		);
	const pending = after.unresolved;
	if (target.kind === "pr")
		parts.push(`${pending.length} unresolved review thread(s).`);
	if (pending.length) {
		parts.push(
			`Unresolved: ${pending
				.slice(0, 8)
				.map((item) => item.url)
				.join(
					" ",
				)}${pending.length > 8 ? ` (${pending.length - 8} more)` : ""}.`,
		);
		parts.push(
			"gh api graphql: paginate reviewThreads and comments; skip isResolved threads.",
		);
	}
	if (count)
		parts.push(
			`${count} conversation/review update(s). Context: gh ${target.kind === "pr" ? "pr" : "issue"} view ${target.number} --repo ${repo} --comments`,
		);
	parts.push(
		"Assess feedback against task scope. If replying, verify posting account and post the fix or rationale in its discussion.",
	);
	if (target.kind === "pr")
		parts.push(
			"Resolve only after the work is complete. Skip unchanged resolved threads.",
		);
	return { text: parts.join("\n"), summary: updates.join(" · ") };
}
