// One run of a routine on the session's worker: the script, then what it asks for.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { author } from "../author.ts";
import { steerWake } from "./wake.ts";
import type { persistentWaits } from "../shared/roam-waits/worker.ts";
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
	waits: ReturnType<typeof persistentWaits>,
): Promise<Outcome> {
	const { name, prompt, request } = job;
	const checked: Outcome = job.script
		? await check(open, main, job, context)
		: { ending: "wake", text: job.event ? formatEventText(job.event) : "" };
	if (checked.ending === "post" && checked.postTo !== "feed")
		await post(open, main, { name, text: checked.text, request }, context);
	if (checked.ending !== "wake") return checked;

	const task = [prompt, checked.text && found(checked.text)]
		.filter(Boolean)
		.join("\n\n");
	const { memory, done, feedText, feedCard, feedLinks, postTo } = checked;
	const kept = {
		...(memory === undefined ? {} : { memory }),
		...(done ? { done } : {}),
		...(feedText === undefined ? {} : { feedText }),
		...(feedCard === undefined ? {} : { feedCard }),
		...(feedLinks === undefined ? {} : { feedLinks: [...feedLinks] }),
		...(postTo === undefined ? {} : { postTo }),
	};
	if (job.inChat) {
		if (!(await steerWake(open, main, name, task, request, waits, context)))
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

function formatEventText(raw: string): string {
	try {
		const parsed = JSON.parse(raw) as {
			summary?: string;
			topic?: string;
			payload?: Record<string, unknown>;
		};
		const parts = [parsed.summary || parsed.topic || "Event"];
		if (parsed.payload && typeof parsed.payload["text"] === "string") {
			parts.push(parsed.payload["text"]);
		}
		return parts.filter(Boolean).join("\n\n");
	} catch {
		return raw;
	}
}

async function check(
	open: OpenHarness,
	main: ConversationKey,
	{ script, memory, tool, conversation, event }: Job,
	context: Context,
): Promise<Outcome> {
	const { run } = await runInSession(
		open,
		main,
		{
			script,
			memory,
			tool,
			conversation,
			...(event === undefined ? {} : { event }),
		},
		context,
	);
	const {
		ending,
		memory: next,
		done,
		feedText,
		feedCard,
		feedLinks,
		postTo,
	} = run;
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
		...(feedText === undefined ? {} : { feedText }),
		...(feedCard === undefined ? {} : { feedCard }),
		...(feedLinks === undefined ? {} : { feedLinks: [...feedLinks] }),
		...(postTo === undefined ? {} : { postTo }),
	};
}
