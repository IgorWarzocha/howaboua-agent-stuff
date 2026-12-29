import {
	agentTool,
	arr,
	described,
	forbidden,
	int,
	obj,
	oneOf,
	opt,
	type SessionId,
	str,
	unknown,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { chord, raiseAsAgents } from "@earendil-works/pi-roam/v1/worker";
import {
	defineTool,
	getThingWith,
	type HarnessTool,
	makeAsAgents,
	type SessionObjects,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type AgentSettings,
	ConnectRequest,
	type ConnectionStatus,
	type DiscaId,
	DiscaKind,
	type DiscaPages,
	EMPTY_DISCA_PAGES,
	TuneSettings,
} from "../contract.ts";
import { CHANNEL_POLICIES } from "../discord/config.ts";
import { defaults } from "../defaults.ts";
import { GUIDE } from "../shared/starter.ts";
import { discordRequest } from "../turns/origin.ts";
import { missing, problems } from "./check.ts";

export const SETUP = agentTool(DiscaKind.name, "setup");
const Id = str({ max: 20 });

type Here = {
	objects: SessionObjects | undefined;
	/** The Disca settings in effect here, if any. */
	thing: DiscaId | undefined;
	settings: AgentSettings | undefined;
	saved: { bot: boolean; bridge: boolean } | undefined;
	hardRules: string | undefined;
	pages: DiscaPages | undefined;
	session: SessionId;
	status(): ConnectionStatus | null;
};

export const setupTool = (here: () => Here): HarnessTool =>
	defineTool({
		name: SETUP,
		scope: "main",
		description:
			"Set yourself up as a Discord bot, inspect config/status, create Roam Pages, or tune safe operational settings. {}→the steps",
		parameters: obj({
			action: opt(oneOf("pages", "files", "connect", "status", "tune")),
			tune: opt(
				described(
					TuneSettings,
					"For action: tune — operational settings to update (timeZone, naps, dreams, contextTokens, threads, discord status/wake/aliases)",
				),
			),
			name: opt(described(str({ min: 1, max: 32 }), "What people call you")),
			owner_id: opt(
				described(
					Id,
					"The Discord user who can change you. The form suggests whoever made the bot",
				),
			),
			channel_ids: opt(
				described(
					arr(Id, { max: 200 }),
					"Only if you were given IDs. The person picks channels by name in the form",
				),
			),
			ignored_channel_ids: opt(arr(Id, { max: 200 })),
			user_ids: opt(
				described(
					arr(Id, { max: 200 }),
					"Only these people. Empty: everyone in the channels",
				),
			),
			answers: opt(
				described(
					oneOf(...CHANNEL_POLICIES),
					"mentions: when called. channels: to everything in channel_ids. all: to everything",
				),
			),
			also_called: opt(arr(str({ min: 1, max: 80 }), { max: 50 })),
			time_zone: opt(described(str({ max: 60 }), "Such as Europe/London")),
			status_text: opt(str({ max: 128 })),
			connection: opt(
				described(
					oneOf("own", "gateway"),
					"own: your own bot. gateway: one channel through Agent Bridge’s bot, needs the bridge_ values",
				),
			),
			bridge_port: opt(int({ min: 0, max: 65535 })),
			bridge_channel: opt(Id),
			bridge_label: opt(
				described(
					str({ max: 66 }),
					"With gateway: who is speaking, such as Sam's Disca",
				),
			),
			bridge_bot_id: opt(
				described(
					Id,
					"With gateway: the shared bot, so you hear the other agents",
				),
			),
			env_file: opt(
				described(str({ max: 4096 }), "Full path of an existing bot’s .env"),
			),
		}),
		structuredOutputSchema: unknown(),
		async execute(args, api, context) {
			const answer = (value: string) => ({
				output: [{ type: "text" as const, text: value }],
				structuredOutput: value,
			});
			// Whoever talks on Discord must never move the bot to other rooms or other owners.
			if (
				await api.commit(
					(tx) => discordRequest(tx, api.conversationId),
					context,
				)
			)
				throw new Error(
					"Set yourself up only when a person asks in Roam, not from Discord.",
				);
			const now = here();
			if (!args.action) return answer(GUIDE);
			if (args.action === "status") {
				const status = now.status();
				if (!now.settings || !now.saved)
					return answer("Not set up yet. Call this with {} for the steps.");
				const lacking = missing(now.settings, now.saved);
				const {
					name,
					files,
					timeZone,
					naps,
					dreams,
					afterNap,
					contextTokens,
					threads,
					side,
					discord,
				} = now.settings;
				return answer(
					JSON.stringify({
						name,
						timeZone,
						naps,
						dreams,
						afterNapSet: Boolean(afterNap.trim()),
						contextTokens,
						threads,
						side,
						files,
						discord,
						hardRulesSet: Boolean(now.hardRules?.trim()),
						pages: now.pages ?? EMPTY_DISCA_PAGES,
						saved: now.saved,
						connection: status?.connection ?? "not connected",
						paused: status?.paused ?? false,
						queued: status?.queued ?? 0,
						active: status?.active ?? false,
						napping: status?.napping ?? false,
						...(status?.held ? { held: status.held } : {}),
						...(status?.heldRequest ? { heldRequest: status.heldRequest } : {}),
						...(status?.uncertain.length
							? { uncertain: status.uncertain }
							: {}),
						...(status?.error ? { error: status.error } : {}),
						...(lacking.length ? { missing: lacking } : {}),
					}),
				);
			}
			if (args.action === "tune") {
				if (!now.thing)
					throw new Error("Not set up yet. Call this with {} for the steps.");
				const patch: TuneSettings = {
					...(args.tune ?? {}),
					...(args.time_zone !== undefined && args.tune?.timeZone === undefined
						? { timeZone: args.time_zone }
						: {}),
					...((args.status_text !== undefined ||
						args.also_called !== undefined) &&
					args.tune?.discord === undefined
						? {
								discord: {
									...(args.status_text !== undefined
										? { statusText: args.status_text }
										: {}),
									...(args.also_called !== undefined
										? { aliases: args.also_called }
										: {}),
								},
							}
						: {}),
				};
				if (!Object.keys(patch).length)
					throw new Error(
						"Pass at least one operational field in tune (timeZone, naps, dreams, contextTokens, threads, or discord status/wake/aliases).",
					);
				const thing = now.thing;
				await chord(async (ctx) => {
					const ref = await getThingWith(DiscaKind, thing, "use", ctx);
					await ref.tune(patch, ctx);
				}, context);
				return answer(JSON.stringify({ tuned: patch }));
			}
			if (args.action === "pages" || args.action === "files") {
				if (!now.objects) throw forbidden("disca: the session is not ready");
				const { objects } = now;
				const workspace = now.session as unknown as WorkspaceId;
				const name = args.name ?? now.settings?.name ?? defaults.name;
				const thing =
					now.thing ??
					(await chord(
						(ctx) =>
							makeAsAgents(
								objects.here,
								workspace,
								DiscaKind,
								{ name: "Disca", input: {} },
								ctx,
							),
						context,
					));
				const pages = await chord(async (ctx) => {
					const ref = await getThingWith(DiscaKind, thing, "use", ctx);
					return ref.ensurePages({ session: now.session, name }, ctx);
				}, context);
				return answer(
					JSON.stringify({
						pages,
						next: "Edit your Identity and Working Rules Pages with pi__markdown_documents__document__edit/write. Your owner sets Hard Rules during connect or in Settings.",
					}),
				);
			}
			const before = now.settings ?? defaults;
			const name = args.name ?? before.name;
			const settings: AgentSettings = {
				...before,
				name,
				timeZone: args.time_zone ?? before.timeZone,
				discord: {
					...before.discord,
					ownerId: args.owner_id ?? before.discord.ownerId,
					allowedChannelIds:
						args.channel_ids ?? before.discord.allowedChannelIds,
					excludedChannelIds:
						args.ignored_channel_ids ?? before.discord.excludedChannelIds,
					allowedUserIds: args.user_ids ?? before.discord.allowedUserIds,
					channelPolicy: args.answers ?? before.discord.channelPolicy,
					aliases: [
						...new Set([
							name,
							...(args.also_called ??
								(now.settings ? before.discord.aliases : [])),
						]),
					],
					statusText: args.status_text ?? before.discord.statusText,
					connection: args.connection ?? before.discord.connection,
					bridgePort: args.bridge_port ?? before.discord.bridgePort,
					bridgeChannelId:
						args.bridge_channel ?? before.discord.bridgeChannelId,
					bridgeLabel: args.bridge_label ?? before.discord.bridgeLabel,
					externalAgentBotId:
						args.bridge_bot_id ?? before.discord.externalAgentBotId,
				},
			};
			const wrong = problems(settings);
			if (!args.env_file && settings.discord.connection === "gateway") {
				if (!settings.discord.ownerId)
					wrong.push(
						"Ask for the person’s own Discord user ID and pass it as owner_id.",
					);
				if (!settings.discord.bridgePort || !settings.discord.bridgeLabel)
					wrong.push("Pass bridge_port, bridge_channel and bridge_label.");
			}
			if (wrong.length) throw new Error(wrong.join(" "));
			if (!now.objects) throw forbidden("disca: the session is not ready");
			const { objects } = now;
			const workspace = now.session as unknown as WorkspaceId;
			const thing =
				now.thing ??
				(await chord(
					(ctx) =>
						makeAsAgents(
							objects.here,
							workspace,
							DiscaKind,
							{ name: "Disca", input: {} },
							ctx,
						),
					context,
				));
			await raiseAsAgents(
				ConnectRequest,
				{
					input: {
						thing,
						workspace,
						session: now.session,
						settings,
						...(args.env_file ? { envFile: args.env_file } : {}),
					},
					why: `${name} is ready to go on Discord.`,
				},
				context,
			);
			return answer(
				"Asked. The form takes the person through making the bot, adding it to a server and picking channels. Call status after they say it’s done.",
			);
		},
	});
