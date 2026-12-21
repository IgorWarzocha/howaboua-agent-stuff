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
import { getSitesAuth } from "./src/auth.js";
import { SitesClient } from "./src/client.js";
import { call, documentation } from "./src/facade.js";
import { boundedJson, redact } from "./src/shared/redact.js";

async function result(run: () => Promise<unknown>) {
	try {
		const value = await run();
		const text = typeof value === "string" ? value : boundedJson(value);
		if (text.startsWith("{")) {
			const parsed: unknown = JSON.parse(text);
			if (
				isRecord(parsed) &&
				parsed["ok"] === false &&
				isRecord(parsed["error"])
			) {
				const info = parsed["error"];
				throw Object.assign(new Error(String(info["message"])), info);
			}
		}
		return { content: [{ type: "text" as const, text }], details: undefined };
	} catch (error) {
		const info = error instanceof Error ? error : new Error(String(error));
		throw new Error(
			[
				redact(info.message),
				"topic" in info &&
				info.topic &&
				!info.message.includes("sites_documentation(")
					? `See sites_documentation({topic:${JSON.stringify(info.topic)}})`
					: undefined,
				"termsUrl" in info && info.termsUrl
					? `Terms: ${redact(info.termsUrl)}`
					: undefined,
				"details" in info && info.details
					? boundedJson(info.details)
					: undefined,
			]
				.filter(Boolean)
				.join("\n"),
		);
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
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
		cachedClient?.client.reset();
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
		description: "Manage ChatGPT Sites. Call with {} to list actions.",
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
					? documentation("index", client, signal)
					: call(args, client, ctx.cwd, signal),
			);
		},
	});
	const guide = defineTool({
		name: "sites_documentation",
		label: "Sites documentation",
		description:
			"Read a Sites guide or look up resource.action parameters. Call with {} to list topics.",
		parameters: GuideParameters,
		async execute(
			_id,
			args: Static<typeof GuideParameters>,
			signal,
			_onUpdate,
			ctx,
		) {
			const client = getSessionClient(ctx);
			return result(() => documentation(args.topic, client, signal));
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
							tool.name === "sites"
								? "Manage ChatGPT Sites"
								: "Read Sites guides or look up resource.action parameters",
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
