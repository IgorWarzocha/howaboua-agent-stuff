import {
	contribute,
	untilAborted,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	raiseAsServer,
	RequestOutcomeOf,
	ServerRuntime,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { type Routine, Suggestion } from "../contract.ts";
import { type RoamFacetHost, routinesPlugin } from "../plugin.ts";
import { RoutineStore } from "./store.ts";

/** Puts each suggestion in the Inbox once and starts or drops the routine by the answer. */
export function followSuggestions(host: RoamFacetHost) {
	contribute(host, routinesPlugin.id("suggestions"), (self) => {
		const store = self.get(RoutineStore, {});
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			const asked = new Set<string>();
			const ask = ({
				id,
				session,
				name,
				schedule,
				why,
				prompt,
				script,
			}: Asked) =>
				runtime.value.host.root(async (root) => {
					const { request } = await raiseAsServer(
						await root.get(Things, {}),
						Suggestion,
						{
							// A session is a workspace with the same id.
							workspace: session as unknown as WorkspaceId,
							input: { name, schedule, why, prompt, script },
							why,
							by: { kind: "agent", session },
							// The same after a restart, so nobody is asked twice.
							key: id,
						},
						root,
					);
					const held = await root.get(RequestOutcomeOf, { request });
					const watch = await held.outcome.watch(root);
					try {
						const outcome = await new Promise<{ kind: string }>((resolve) => {
							const look = (value: { kind: string }) => {
								if (value.kind !== "open") resolve(value);
							};
							watch.start(async (call) => {
								if (call.kind === "value") look(call.value);
							});
							look(watch.value);
							void untilAborted(root).then(() => resolve({ kind: "open" }));
						});
						if (outcome.kind === "open") return;
						await store.answer({ id, yes: outcome.kind === "resolved" }, root);
					} finally {
						await watch.stop();
					}
				}, ctx);
			const look = (routines: readonly Routine[]) => {
				for (const routine of routines) {
					if (routine.state !== "suggested" || asked.has(routine.id)) continue;
					asked.add(routine.id);
					void ask(routine)
						.catch((error: unknown) => {
							if (!ctx.abortSignal?.aborted)
								console.error("routines: a suggestion was not asked", error);
						})
						.finally(() => asked.delete(routine.id));
				}
			};
			const watch = await store.all.watch(ctx);
			watch.start(async (call) => {
				if (call.kind === "value") look(call.value);
			});
			look(watch.value);
			try {
				await untilAborted(ctx);
			} finally {
				await watch.stop();
			}
		});
	});
}

type Asked = Pick<
	Routine,
	"id" | "session" | "name" | "schedule" | "why" | "prompt" | "script"
>;
