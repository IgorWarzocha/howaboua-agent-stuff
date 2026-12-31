// Place-inheritable hard rules for bots and one-time migration from legacy Shared rules.
import {
	contribute,
	obj,
	type Reference,
	reportError,
	type ThingId,
	ThingsList,
	untilAborted,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	makeThing,
	thingIdFor,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { BotRulesKind, Rules } from "../contract.ts";
import { botsPlugin, type RoamFacetHost } from "../plugin.ts";
import { BotStore } from "./store.ts";

const GLOBAL_RULES_KEY = botsPlugin.id("global-rules");

const BotRulesValue = botsPlugin.thingValue(BotRulesKind, "hard-rules", {
	version: 1,
	schema: obj({ rules: Rules }),
	empty: { rules: "" },
});

/** Serves `BotRulesKind`, migrates legacy `Shared` doc once, and tracks live Global hard rules for v8 `accepts`. */
export function serveBotRules(host: RoamFacetHost) {
	let latestGlobalRules = "";

	thingServer(host, BotRulesKind, {
		values: [BotRulesValue],
		making: async ({ thing, input }, ctx) => {
			await BotRulesValue.start(thing, { rules: input.rules ?? "" }, ctx);
		},
		implement: ({ self, thing }) => {
			const saved = BotRulesValue.at(self, thing);
			return {
				rules: () => self.derive([saved.value], ([value]) => value.rules),
				setRules: async ({ rules }, ctx) => {
					await saved.update(() => ({ rules }), ctx);
					return null;
				},
			};
		},
	});

	contribute(host, botsPlugin.id("global-rules"), (part) => {
		part.onLive(async (ctx) => {
			const store = await ctx.get(BotStore, {});
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const migratedId = thingIdFor(pi, BotRulesKind, GLOBAL_RULES_KEY);
			const listRef = await ctx.get(ThingsList, {
				workspace: pi,
				kind: BotRulesKind.name,
				from: "here",
			});
			const listWatch = await listRef.list.watch(ctx);
			const legacyWatch = await store.sharedRules.watch(ctx);
			type RuleWatch = Awaited<
				ReturnType<
					NonNullable<Reference<typeof BotRulesKind.contract>["rules"]>["watch"]
				>
			>;
			const ruleWatches = new Map<
				ThingId,
				{
					ref: Reference<typeof BotRulesKind.contract>;
					watch: RuleWatch;
				}
			>();
			let migrating: Promise<void> | undefined;
			let migratedFallback = "";

			const publish = () => {
				const rows = listWatch.value.rows.filter(
					(row) => row.available && !row.hidden,
				);
				if (ruleWatches.has(migratedId)) migratedFallback = "";
				const texts = rows.flatMap((row) => {
					const entry = ruleWatches.get(row.thing);
					const read = entry && withTicks(entry.ref, "read");
					const text = read?.rules.value.trim();
					return text ? [text] : [];
				});
				const legacy = legacyWatch.value.trim() || migratedFallback;
				latestGlobalRules = texts.length ? texts.join("\n\n") : legacy;
			};

			const syncWatches = async () => {
				const rows = listWatch.value.rows.filter(
					(row) => row.available && !row.hidden,
				);
				const keep = new Set(rows.map((row) => row.thing));
				for (const [id, entry] of ruleWatches) {
					if (keep.has(id)) continue;
					ruleWatches.delete(id);
					await entry.watch.stop().catch(() => {});
					entry.ref.release();
				}
				for (const row of rows) {
					if (ruleWatches.has(row.thing) || ctx.abortSignal?.aborted) continue;
					const ref = await ctx.get(BotRulesKind.contract, {
						workspace: pi,
						thing: row.thing,
					});
					const read = withTicks(ref, "read");
					if (!read) {
						ref.release();
						continue;
					}
					const watch = await read.rules.watch(ctx);
					watch.start(async () => publish());
					ruleWatches.set(row.thing, { ref, watch });
				}
				publish();
			};

			const maybeMigrate = () => {
				const legacy = legacyWatch.value;
				if (!legacy.trim() || migrating || ctx.abortSignal?.aborted) return;
				migrating = (async () => {
					const rows = listWatch.value.rows.filter(
						(row) => row.available && !row.hidden,
					);
					const hasMigrated = rows.some((row) => row.thing === migratedId);
					if (!rows.length) {
						await makeThing(
							things,
							BotRulesKind,
							{
								workspace: pi,
								name: "Bot hard rules",
								input: { rules: legacy },
								by: { kind: "plugin", plugin: botsPlugin.name },
								key: GLOBAL_RULES_KEY,
							},
							ctx,
						);
						migratedFallback = legacy.trim();
						await store.setSharedRules({ rules: "" }, ctx);
					} else if (hasMigrated) {
						await store.setSharedRules({ rules: "" }, ctx);
					}
				})()
					.catch((error: unknown) => {
						if (!ctx.abortSignal?.aborted)
							reportError("bots: could not migrate global rules", error, ctx);
					})
					.finally(() => {
						migrating = undefined;
					});
			};

			let sync = Promise.resolve();
			const queueSync = () => {
				sync = sync
					.then(async () => {
						await syncWatches();
						maybeMigrate();
					})
					.catch((error: unknown) => {
						if (!ctx.abortSignal?.aborted)
							reportError("bots: could not watch global rules", error, ctx);
					});
			};

			listWatch.start(async () => queueSync());
			legacyWatch.start(async () => {
				publish();
				maybeMigrate();
			});
			queueSync();
			try {
				await untilAborted(ctx);
			} finally {
				await sync.catch(() => {});
				await migrating?.catch(() => {});
				await listWatch.stop().catch(() => {});
				await legacyWatch.stop().catch(() => {});
				for (const entry of ruleWatches.values()) {
					await entry.watch.stop().catch(() => {});
					entry.ref.release();
				}
				ruleWatches.clear();
				listRef.release();
				store.release();
				things.release();
			}
		});
	});

	return { currentGlobalRules: () => latestGlobalRules };
}
