// Server implementation of FeedKind (tool switches + bot chain guardrails).
import {
	arr,
	bool,
	int,
	obj,
	type Static,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { thingServer, Things } from "@earendil-works/pi-roam/v1/server";
import {
	DEFAULT_GUARDRAILS,
	type FeedGuardrails,
	FeedKind,
	FEED_SWITCHES,
	FeedSwitch,
} from "../contract.ts";
import { feedPlugin, type RoamContext, type RoamFacetHost } from "../plugin.ts";

const FeedToolsStateSchema = obj({
	disabled: arr(FeedSwitch),
	maxBotChainDepth: int({ min: 0, max: 50 }),
	botCooldownSeconds: int({ min: 0, max: 3600 }),
	pauseBotAuto: bool(),
});
type FeedToolsState = Static<typeof FeedToolsStateSchema>;

const FeedToolsValue = feedPlugin.thingValue(FeedKind, "feed-tools", {
	version: 1,
	schema: FeedToolsStateSchema,
	empty: {
		disabled: [],
		...DEFAULT_GUARDRAILS,
	},
});

function normalizeDisabled(list: readonly FeedSwitch[]): FeedSwitch[] {
	const set = new Set<string>(list);
	return FEED_SWITCHES.filter((sw) => set.has(sw));
}

// ThingsList is ordered nearest last. A project override belongs only to
// that project and its descendants. Global posts use the Pi's own Feed.
export async function guardrailsFor(
	workspace: WorkspaceId | null,
	ctx: RoamContext,
): Promise<FeedGuardrails | undefined> {
	const place = workspace ?? (await (await ctx.get(Things, {})).pi({}, ctx));
	const list = await ctx.get(ThingsList, {
		workspace: place,
		kind: FeedKind.name,
		from: "",
	});
	const { rows } = await until(list.list, () => true, ctx);
	const nearest = rows.findLast((row) => !row.hidden);
	if (!nearest) return undefined;
	const held = withTicks(
		await ctx.get(FeedKind.contract, {
			workspace: nearest.from ?? place,
			thing: nearest.thing,
		}),
		"read",
	);
	if (!held) return undefined;
	const [maxBotChainDepth, botCooldownSeconds, pauseBotAuto] =
		await Promise.all([
			until(held.maxBotChainDepth, () => true, ctx),
			until(held.botCooldownSeconds, () => true, ctx),
			until(held.pauseBotAuto, () => true, ctx),
		]);
	return { maxBotChainDepth, botCooldownSeconds, pauseBotAuto };
}

export function serveFeedKind(host: RoamFacetHost) {
	thingServer(host, FeedKind, {
		values: [FeedToolsValue],
		making: async ({ thing, input }, ctx) => {
			const next: FeedToolsState = {
				disabled: normalizeDisabled(input.disabled),
				maxBotChainDepth: input.maxBotChainDepth,
				botCooldownSeconds: input.botCooldownSeconds,
				pauseBotAuto: input.pauseBotAuto,
			};
			await FeedToolsValue.start(thing, next, ctx);
		},
		implement: ({ self, thing }) => {
			const state = FeedToolsValue.at(self, thing);
			return {
				disabled: () =>
					self.derive([state.value], ([v]) => normalizeDisabled(v.disabled)),
				maxBotChainDepth: () =>
					self.derive([state.value], ([v]) => v.maxBotChainDepth),
				botCooldownSeconds: () =>
					self.derive([state.value], ([v]) => v.botCooldownSeconds),
				pauseBotAuto: () => self.derive([state.value], ([v]) => v.pauseBotAuto),
				switchTool: async ({ tool, on }, ctx) => {
					let nextDisabled: FeedSwitch[] = [];
					await state.update((current) => {
						const set = new Set<FeedSwitch>(current.disabled);
						if (on) set.delete(tool);
						else set.add(tool);
						nextDisabled = normalizeDisabled([...set]);
						return { ...current, disabled: nextDisabled };
					}, ctx);
					return nextDisabled;
				},
				setGuardrails: async (input, ctx) => {
					await state.update(
						(current) => ({
							...current,
							maxBotChainDepth: input.maxBotChainDepth,
							botCooldownSeconds: input.botCooldownSeconds,
							pauseBotAuto: input.pauseBotAuto,
						}),
						ctx,
					);
					return input;
				},
			};
		},
	});
}
