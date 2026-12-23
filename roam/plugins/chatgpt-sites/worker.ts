import {
	GUIDE_DISCOVERY,
	SITES_DESCRIPTION,
	SITES_DISCOVERY,
} from "./shared/tool-copy.ts";
import {
	type Context,
	type JsonObject,
	contribute,
	defineFacet,
	obj,
	opt,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	againWhen,
	defineTool,
	type InterfaceHeld,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { authorizeCodex } from "./auth.ts";
import {
	DOCUMENTATION_TOOL,
	SITES_TOOL,
	SitesSettingsKind,
} from "./contract.ts";
import { sitesPlugin } from "./plugin.ts";
import { PccToolPresentation } from "./shared/tool-presentation.ts";
import {
	NodeExecutionEnv,
	type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import { SitesClient, type SitesDiscoveryCache } from "./shared/client.ts";
import { documentation } from "./shared/documentation.ts";
import guidesByTopic from "./shared/docs.json" with { type: "json" };
import { call } from "./shared/facade.ts";
import { gitForContext } from "./native-git.ts";
import { resultText } from "./shared/result.ts";
import { publication } from "./publication/metadata.ts";

function readTopic(topic: string) {
	const guides: Record<string, string> = guidesByTopic;
	const guide = Object.hasOwn(guides, topic) ? guides[topic] : undefined;
	if (guide === undefined) throw new Error("Unknown Sites documentation topic");
	return guide;
}

async function result(run: () => Promise<unknown>) {
	const text = await resultText(run);
	return { output: [{ type: "text" as const, text }], structuredOutput: text };
}

export default defineFacet((host) => {
	contribute(host, sitesPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[SITES_TOOL]: { alias: "sites", exposure: "hidden" },
			[DOCUMENTATION_TOOL]: {
				alias: "sites_documentation",
				exposure: "hidden",
			},
		});
	});
	contribute(host, sitesPlugin.id("worker"), (object) => {
		let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		thingHarness(object, ModelProvider, (things) => {
			providers = things;
			return {};
		});
		thingHarness(object, SitesSettingsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) return {};
			const again = againWhen([use.enabled], (v) => v);
			if (!use.enabled.value) return { again };

			const discovery: SitesDiscoveryCache = {};
			const clientFor = (api: ToolExecutionApi, context: Context) =>
				new SitesClient({
					discovery,
					login:
						"Sites rejected the Codex OAuth login. Check the provider in Settings.",
					authProvider: () => authorizeCodex(providers, api, context),
					signal: context.abortSignal,
				});
			const sites = defineTool({
				name: SITES_TOOL,
				subject: ({ resource, action }, result): JsonObject => {
					const item = publication(resource, action, result?.structuredOutput);
					if (!item) return {};
					return JSON.stringify(item).length <= 1024
						? item
						: { title: item.title, status: item.status };
				},
				structuredOutputSchema: str(),
				description: SITES_DISCOVERY,
				parameters: obj({
					resource: opt(str()),
					action: opt(str()),
					params: opt(obj({}, { open: true })),
				}),
				replay: "unsafe",
				outputLimits: { maxBytes: 32000, maxLines: Number.MAX_SAFE_INTEGER },
				async execute(args, api, context) {
					return result(async () => {
						const client = clientFor(api, context);
						if (!Object.keys(args).length)
							return documentation("index", readTopic, client);
						context.abortSignal?.throwIfAborted();
						if (
							!(api.env instanceof NodeExecutionEnv) ||
							api.env.id !== "node:local"
						)
							return call(args, client, undefined, {
								signal: context.abortSignal,
							});
						return call(args, client, api.env.cwd, {
							run: gitForContext(api.env, context),
							signal: context.abortSignal,
						});
					});
				},
			});
			const docs = defineTool({
				name: DOCUMENTATION_TOOL,
				structuredOutputSchema: str(),
				description: GUIDE_DISCOVERY,
				parameters: obj({ topic: opt(str()) }),
				replay: "safe",
				outputLimits: { maxBytes: 16000, maxLines: Number.MAX_SAFE_INTEGER },
				async execute(args, api, context) {
					return result(() =>
						documentation(args.topic, readTopic, clientFor(api, context)),
					);
				},
			});
			return {
				description: SITES_DESCRIPTION,
				tools: [sites, docs],
				again,
			};
		});
	});
});
