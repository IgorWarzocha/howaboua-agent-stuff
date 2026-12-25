// One run of a routine on the session's worker: the script, then what it asks for.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { author } from "../author.ts";
import type { Job, Outcome } from "../contract.ts";
import { workAside } from "./aside.ts";
import { runInSession } from "./in-session.ts";
import { found } from "../tool-copy.ts";
import { post } from "./post.ts";

export async function runRoutine(
	open: OpenHarness,
	main: ConversationKey,
	job: Job,
	context: Context,
): Promise<Outcome> {
	const { name, prompt, request } = job;
	const checked: Outcome = job.script
		? await check(open, main, job, context)
		: { ending: "wake", text: "" };
	if (checked.ending === "post")
		await post(open, main, { name, text: checked.text, request }, context);
	if (checked.ending !== "wake") return checked;

	const task = [prompt, checked.text && found(checked.text)]
		.filter(Boolean)
		.join("\n\n");
	const { memory, done } = checked;
	const kept = {
		...(memory === undefined ? {} : { memory }),
		...(done ? { done } : {}),
	};
	if (job.inChat) {
		await open.submit(
			main,
			{ text: task, requestId: request, author: author(name) },
			context,
		);
		return { ending: "wake", text: checked.text || prompt, ...kept };
	}
	const { text, cost } = await workAside(
		open,
		main,
		{ name, task, reports: job.reports, request },
		context,
	);
	if (text) await post(open, main, { name, text, request }, context);
	return { ending: text ? "post" : "quiet", text, cost, ...kept };
}

async function check(
	open: OpenHarness,
	main: ConversationKey,
	{ script, memory, tool, conversation }: Job,
	context: Context,
): Promise<Outcome> {
	const { run } = await runInSession(
		open,
		main,
		{ script, memory, tool, conversation },
		context,
	);
	const { ending, memory: next, done } = run;
	const text =
		ending.kind === "quiet"
			? ""
			: ending.kind === "failed"
				? ending.error
				: ending.text;
	return {
		ending: ending.kind,
		text,
		...(next === undefined ? {} : { memory: next }),
		...(done ? { done } : {}),
	};
}
