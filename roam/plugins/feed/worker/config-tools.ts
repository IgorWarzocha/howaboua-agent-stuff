// FeedKind inspect/config/make tools registered inside `thingHarness` when Feed is held.
import {
	agentTool,
	arr,
	bool,
	int,
	obj,
	opt,
	str,
	until,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	type CodeModeTool,
	defineTool,
	getThingWith,
	inEffectAt,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	DEFAULT_GUARDRAILS,
	FeedId,
	FeedKind,
	FeedSwitch,
} from "../contract.ts";

const THING_FROM = `\`thing\` from ${agentTool(Workspace.name, "things")} or a make's answer (omit for the Feed in effect here)`;

export function buildFeedConfigTools(
	here: SessionObjects["here"],
	defaultThing: FeedId,
): CodeModeTool[] {
	const config = defineTool({
		name: agentTool(FeedKind.name, "config"),
		description: `Reads a Feed settings thing (${THING_FROM}): disabled tool switches and bot-chain guardrails.`,
		parameters: obj({
			thing: opt(FeedId),
		}),
		structuredOutputSchema: obj({
			thing: FeedId,
			disabled: arr(FeedSwitch),
			maxBotChainDepth: int(),
			botCooldownSeconds: int(),
			pauseBotAuto: bool(),
		}),
		execute: async ({ thing }, _api, context) => {
			const target = thing ?? defaultThing;
			const result = await chord(async (ctx) => {
				const ref = await getThingWith(FeedKind, target, "read", ctx);
				const [disabled, maxBotChainDepth, botCooldownSeconds, pauseBotAuto] =
					await Promise.all([
						until(ref.disabled, () => true, ctx),
						until(ref.maxBotChainDepth, () => true, ctx),
						until(ref.botCooldownSeconds, () => true, ctx),
						until(ref.pauseBotAuto, () => true, ctx),
					]);
				return {
					thing: target,
					disabled: [...disabled],
					maxBotChainDepth,
					botCooldownSeconds,
					pauseBotAuto,
				};
			}, context);
			return answered(result);
		},
	});

	const switchTool = defineTool({
		name: agentTool(FeedKind.name, "switch"),
		description: `Turns one Feed tool switch (\`read\`, \`post\`, \`reply\`, \`react\`, \`follow\`) on or off on a Feed settings thing (${THING_FROM}). Needs Admin.`,
		parameters: obj({
			thing: opt(FeedId),
			tool: FeedSwitch,
			on: bool(),
		}),
		structuredOutputSchema: obj({
			thing: FeedId,
			disabled: arr(FeedSwitch),
		}),
		execute: async ({ thing, tool, on }, _api, context) => {
			const target = thing ?? defaultThing;
			const disabled = await chord(async (ctx) => {
				const ref = await getThingWith(FeedKind, target, "configure", ctx);
				return ref.switchTool({ tool, on }, ctx);
			}, context);
			return answered({ thing: target, disabled: [...disabled] });
		},
	});

	const guardrails = defineTool({
		name: agentTool(FeedKind.name, "guardrails"),
		description: `Updates bot-chain guardrails (\`maxBotChainDepth\`, \`botCooldownSeconds\`, \`pauseBotAuto\`) on a Feed settings thing (${THING_FROM}). Omitted fields stay as they are. Needs Admin.`,
		parameters: obj({
			thing: opt(FeedId),
			maxBotChainDepth: opt(int({ min: 0, max: 50 })),
			botCooldownSeconds: opt(int({ min: 0, max: 3600 })),
			pauseBotAuto: opt(bool()),
		}),
		structuredOutputSchema: obj({
			thing: FeedId,
			maxBotChainDepth: int(),
			botCooldownSeconds: int(),
			pauseBotAuto: bool(),
		}),
		execute: async (
			{ thing, maxBotChainDepth, botCooldownSeconds, pauseBotAuto },
			_api,
			context,
		) => {
			const target = thing ?? defaultThing;
			const updated = await chord(async (ctx) => {
				const ref = await getThingWith(FeedKind, target, "configure", ctx);
				const [curDepth, curCooldown, curPause] = await Promise.all([
					until(ref.maxBotChainDepth, () => true, ctx),
					until(ref.botCooldownSeconds, () => true, ctx),
					until(ref.pauseBotAuto, () => true, ctx),
				]);
				return ref.setGuardrails(
					{
						maxBotChainDepth: maxBotChainDepth ?? curDepth,
						botCooldownSeconds: botCooldownSeconds ?? curCooldown,
						pauseBotAuto: pauseBotAuto ?? curPause,
					},
					ctx,
				);
			}, context);
			return answered({ thing: target, ...updated });
		},
	});

	const make = defineTool({
		name: agentTool(FeedKind.name, "make"),
		description: `Makes a Feed settings override in your session or a place (${WORKSPACE_FROM}), starting from the Feed settings in effect there for any omitted field. Needs Admin. ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceId),
			name: opt(str({ min: 1, max: 200 })),
			disabled: opt(arr(FeedSwitch)),
			maxBotChainDepth: opt(int({ min: 0, max: 50 })),
			botCooldownSeconds: opt(int({ min: 0, max: 3600 })),
			pauseBotAuto: opt(bool()),
		}),
		structuredOutputSchema: obj({ thing: FeedId }),
		execute: async (
			{
				workspace,
				name,
				disabled,
				maxBotChainDepth,
				botCooldownSeconds,
				pauseBotAuto,
			},
			_api,
			context,
		) => {
			const thing = await chord(async (ctx) => {
				const base = await inEffectAt(here, workspace, FeedKind, ctx);
				const read = base && withTicks(base, "read");
				const [baseDisabled, baseDepth, baseCooldown, basePause] = read
					? await Promise.all([
							until(read.disabled, () => true, ctx),
							until(read.maxBotChainDepth, () => true, ctx),
							until(read.botCooldownSeconds, () => true, ctx),
							until(read.pauseBotAuto, () => true, ctx),
						])
					: [
							[],
							DEFAULT_GUARDRAILS.maxBotChainDepth,
							DEFAULT_GUARDRAILS.botCooldownSeconds,
							DEFAULT_GUARDRAILS.pauseBotAuto,
						];
				return makeAsAgents(
					here,
					workspace,
					FeedKind,
					{
						name: name ?? "Feed",
						input: {
							disabled: disabled ?? [...baseDisabled],
							maxBotChainDepth: maxBotChainDepth ?? baseDepth,
							botCooldownSeconds: botCooldownSeconds ?? baseCooldown,
							pauseBotAuto: pauseBotAuto ?? basePause,
						},
					},
					ctx,
				);
			}, context);
			return answered({ thing });
		},
	});

	return [config, switchTool, guardrails, make];
}
