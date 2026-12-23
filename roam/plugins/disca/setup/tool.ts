import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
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
} from "../contract.ts";
import { CHANNEL_POLICIES } from "../discord/config.ts";
import { defaults } from "../defaults.ts";
import { GUIDE, STARTER } from "../shared/starter.ts";
import { discordRequest } from "../turns/origin.ts";
import { missing, problems } from "./check.ts";

export const SETUP = agentTool(DiscaKind.name, "setup");
const Id = str({ max: 20 });

/** Adds what is missing. A file that exists is the person's or the agent's own and stays as it is. */
async function addStarterFiles(home: string, name: string) {
	const added: string[] = [];
	const kept: string[] = [];
	for (const [path, text] of Object.entries(STARTER)) {
		const target = join(home, path);
		await mkdir(dirname(target), { recursive: true });
		try {
			await writeFile(target, text.replaceAll("{{name}}", name), {
				flag: "wx",
			});
			added.push(path);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			kept.push(path);
		}
	}
	return { added, kept };
}

type Here = {
	objects: SessionObjects | undefined;
	/** The Disca settings in effect here, if any. */
	thing: DiscaId | undefined;
	settings: AgentSettings | undefined;
	saved: { bot: boolean; bridge: boolean } | undefined;
	session: SessionId;
	folder(): Promise<string | undefined>;
	status(): ConnectionStatus | null;
};

export const setupTool = (here: () => Here): HarnessTool =>
	defineTool({
		name: SETUP,
		scope: "main",
		description:
			"Set yourself up as a Discord bot, or change that setup. {}→the steps",
		parameters: obj({
			action: opt(oneOf("files", "connect", "status")),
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
				return answer(
					JSON.stringify({
						name: now.settings.name,
						enabled: now.settings.discord.enabled,
						connection: status?.connection ?? "not connected",
						...(lacking.length ? { missing: lacking } : {}),
						...(status?.error ? { error: status.error } : {}),
						...(status?.held ? { held: status.held } : {}),
						queued: status?.queued ?? 0,
					}),
				);
			}
			if (args.action === "files") {
				const home = await now.folder();
				if (!home)
					throw new Error(
						"This session has no working folder on Roam’s own machine.",
					);
				const { added, kept } = await addStarterFiles(
					home,
					args.name ?? now.settings?.name ?? defaults.name,
				);
				return answer(
					`Added: ${added.join(", ") || "nothing"}.${kept.length ? ` Already there, untouched: ${kept.join(", ")}.` : ""} Make DISCA-RULES.md and DISCA.md yours next.`,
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
