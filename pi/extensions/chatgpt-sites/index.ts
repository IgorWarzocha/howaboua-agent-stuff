import { readFile } from "node:fs/promises";
import {
	GUIDE_DESCRIPTION,
	GUIDE_DISCOVERY,
	SITES_DESCRIPTION,
	SITES_DISCOVERY,
} from "./src/shared/tool-copy.ts";
import {
	defineTool,
	type ExtensionAPI,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	map,
	obj,
	opt,
	type Static,
	str,
	unknown,
} from "@earendil-works/pi-schema";
import { getSitesAuth } from "./src/auth.ts";
import { runGit } from "./src/git.ts";
import { SitesClient } from "./src/shared/client.ts";
import { call } from "./src/shared/facade.ts";
import { documentation } from "./src/shared/documentation.ts";
import { resultText } from "./src/shared/result.ts";

function readTopic(topic: string) {
	return readFile(
		new URL("./src/shared/docs/" + topic + ".md", import.meta.url),
		"utf8",
	);
}

async function result(run: () => Promise<unknown>) {
	const text = await resultText(run);
	return { content: [{ type: "text" as const, text }], details: undefined };
}

const SitesParameters = obj(
	{
		resource: opt(str()),
		action: opt(str()),
		params: opt(map(unknown())),
	},
	{ open: false },
);
const GuideParameters = obj({ topic: opt(str()) }, { open: false });

export default async function sitesExtension(pi: ExtensionAPI) {
	let cachedClient: { key: string; client: SitesClient } | undefined;
	let latestCtx: ExtensionContext | undefined;
	const clearSessionClient = () => {
		cachedClient?.client.close();
		cachedClient = undefined;
		latestCtx = undefined;
	};
	pi.on("session_start", clearSessionClient);
	pi.on("session_shutdown", clearSessionClient);

	const getSessionClient = (
		ctx: ExtensionContext,
	): Pick<SitesClient, "schema" | "call"> => {
		latestCtx = ctx;
		const resolveClient = async () => {
			latestCtx = ctx;
			const auth = await getSitesAuth(ctx);
			const key = `${auth.accountId}\0${auth.token}`;
			if (cachedClient?.key === key) {
				return cachedClient.client;
			}
			const client = new SitesClient({
				login:
					"Sites rejected login. Ask the user to renew it with /login openai-codex (legacy OpenAI Codex).",
				authProvider: () => getSitesAuth(latestCtx ?? ctx),
				initialAuth: auth,
				onAuth: (nextAuth) => {
					const nextKey = `${nextAuth.accountId}\0${nextAuth.token}`;
					if (cachedClient?.client === client) {
						cachedClient.key = nextKey;
					}
				},
			});
			cachedClient = { key, client };
			return client;
		};
		return {
			async schema(toolSuffix: string, callSignal?: AbortSignal) {
				const client = await resolveClient();
				return await client.schema(toolSuffix, callSignal);
			},
			async call(toolSuffix: string, args: unknown, callSignal?: AbortSignal) {
				const client = await resolveClient();
				return await client.call(toolSuffix, args, callSignal);
			},
		};
	};

	const sites = defineTool({
		name: "sites",
		label: "Sites",
		description: SITES_DISCOVERY,
		parameters: SitesParameters,
		async execute(
			_id,
			args: Static<typeof SitesParameters>,
			signal,
			_onUpdate,
			ctx,
		) {
			const client = getSessionClient(ctx);
			return result(() =>
				Object.keys(args).length === 0
					? documentation("index", readTopic, client, signal)
					: call(args, client, ctx.cwd, { run: runGit, signal }),
			);
		},
	});
	const guide = defineTool({
		name: "sites_documentation",
		label: "Sites documentation",
		description: GUIDE_DISCOVERY,
		parameters: GuideParameters,
		async execute(
			_id,
			args: Static<typeof GuideParameters>,
			signal,
			_onUpdate,
			ctx,
		) {
			const client = getSessionClient(ctx);
			return result(() => documentation(args.topic, readTopic, client, signal));
		},
	});
	const tools = [sites, guide];
	for (const tool of tools) pi.registerTool(tool);
	try {
		const { adaptToolForCodeMode, registerCodeModeExtensionTools } =
			await import("@howaboua/pi-codex-conversion/code-mode");
		const registration = registerCodeModeExtensionTools(pi, () =>
			tools.map((tool) =>
				adaptToolForCodeMode(
					{
						...tool,
						description:
							tool.name === "sites" ? SITES_DESCRIPTION : GUIDE_DESCRIPTION,
					},
					{
						discovery: "empty",
						deferLoading: true,
					},
				),
			),
		);
		pi.on("session_shutdown", () => registration.unregister());
	} catch (error) {
		if (
			!(error instanceof Error) ||
			!("code" in error) ||
			![
				"ERR_MODULE_NOT_FOUND",
				"MODULE_NOT_FOUND",
				"ERR_PACKAGE_PATH_NOT_EXPORTED",
			].includes(String(error.code)) ||
			!error.message.includes("@howaboua/pi-codex-conversion")
		)
			throw error;
	}
}
