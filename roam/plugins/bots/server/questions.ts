// Puts a bot's question in the Inbox once and brings the answer back to its job.
import { contribute, untilAborted } from "@earendil-works/pi-roam/v1";
import {
	raiseAsServer,
	RequestOutcomeOf,
	ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { type Job, Question } from "../contract.ts";
import { placeOf } from "../place.ts";
import { botsPlugin, type RoamContext, type RoamFacetHost } from "../plugin.ts";
import { DECLINED } from "../tool-copy.ts";
import { BotStore } from "./store.ts";

type Outcome = {
	kind: string;
	answers?: readonly { answer: unknown }[];
};

export function followQuestions(host: RoamFacetHost) {
	contribute(host, botsPlugin.id("questions"), (self) => {
		const store = self.get(BotStore, {});
		const runtime = self.registry(ServerRuntime);

		async function ask(
			{ bot, id, title, says, question }: Job,
			root: RoamContext,
		) {
			// The bot tells its job itself what came of it, so Roam's own notice to it isn't needed.
			const { request } = await raiseAsServer(
				await root.get(Things, {}),
				Question,
				{
					workspace: placeOf(bot),
					input: { job: id, title, question: says },
					why: says,
					by: { kind: "agent", session: bot },
					// The same after a restart, so nobody is asked twice.
					key: question,
				},
				root,
			);
			await store.askedJob({ question, request }, root);
			const held = await root.get(RequestOutcomeOf, { request });
			const watch = await held.outcome.watch(root);
			try {
				const outcome = await new Promise<Outcome>((resolve) => {
					const look = (value: Outcome) => {
						if (value.kind !== "open") resolve(value);
					};
					watch.start(async (call) => {
						if (call.kind === "value") look(call.value);
					});
					look(watch.value);
					void untilAborted(root).then(() => resolve({ kind: "open" }));
				});
				const said = outcome.answers?.at(-1)?.answer as
					| { text: string }
					| undefined;
				if (outcome.kind === "resolved" && said)
					await store.answerJob({ question, text: said.text }, root);
				else if (outcome.kind === "declined")
					await store.answerJob({ question, text: DECLINED }, root);
			} finally {
				await watch.stop();
			}
		}

		self.onLive(async (ctx) => {
			const asked = new Set<string>();
			const look = (jobs: readonly Job[]) => {
				for (const job of jobs) {
					const { question, state } = job;
					if (state !== "waiting" || !question || asked.has(question)) continue;
					asked.add(question);
					void runtime.value.host
						.root((root) => ask(job, root), ctx)
						.catch((error: unknown) => {
							asked.delete(question);
							if (!ctx.abortSignal?.aborted)
								console.error("bots: a question was not asked", error);
						});
				}
			};
			const watch = await store.known.watch(ctx);
			watch.start(async (call) => {
				if (call.kind === "value") look(call.value.jobs);
			});
			look(watch.value.jobs);
			try {
				await untilAborted(ctx);
			} finally {
				await watch.stop();
			}
		});
	});
}
