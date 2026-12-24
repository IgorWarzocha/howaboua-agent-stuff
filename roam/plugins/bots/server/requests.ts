// Puts things in the Inbox once each and waits for what people say, also over a restart.
import {
	contribute,
	type Reference,
	type RequestId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import {
	RequestOutcomeOf,
	ServerRuntime,
} from "@earendil-works/pi-roam/v1/server";
import { botsPlugin, type RoamContext, type RoamFacetHost } from "../plugin.ts";
import type { State } from "./state.ts";
import { BotStore } from "./store.ts";

export type Store = Reference<typeof BotStore>;
type Outcome = {
	kind: string;
	answers?: readonly { person: string; answer: unknown }[];
};

/** Nothing while it is open, so only when Roam stops. */
export async function outcomeOf(request: RequestId, root: RoamContext) {
	const held = await root.get(RequestOutcomeOf, { request });
	const watch = await held.outcome.watch(root);
	try {
		return await new Promise<Outcome | undefined>((resolve) => {
			const look = (value: Outcome) => {
				if (value.kind !== "open") resolve(value);
			};
			watch.start(async (call) => {
				if (call.kind === "value") look(call.value);
			});
			look(watch.value);
			void untilAborted(root).then(() => resolve(undefined));
		});
	} finally {
		await watch.stop();
	}
}

/** Runs `handle` once for each item there is or will be, and again after a failure. */
export function handleEach<T>(
	host: RoamFacetHost,
	name: string,
	items: (state: State) => readonly { key: string; item: T }[],
	handle: (item: T, store: Store, root: RoamContext) => Promise<void>,
) {
	contribute(host, botsPlugin.id(name), (self) => {
		const store = self.get(BotStore, {});
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			const seen = new Set<string>();
			const look = (state: State) => {
				for (const { key, item } of items(state)) {
					if (seen.has(key)) continue;
					seen.add(key);
					void runtime.value.host
						.root((root) => handle(item, store, root), ctx)
						.catch((error: unknown) => {
							seen.delete(key);
							if (!ctx.abortSignal?.aborted)
								console.error(`bots: ${name} went wrong`, error);
						});
				}
			};
			const watch = await store.known.watch(ctx);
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
