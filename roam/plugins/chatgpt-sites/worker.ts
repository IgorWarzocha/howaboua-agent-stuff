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
import { SitesClient } from "./client.ts";
import { documentation } from "./documentation.ts";
import { call } from "./facade.ts";
import { createNativeSitesProjectCapability } from "./native-project.ts";
import { boundedJson, redact } from "./shared/redact.ts";
import { publication } from "./publication.ts";
// Preserve bounded results and actionable, redacted provider failures.
async function result(run: () => Promise<unknown>) {
	try {
		const value = await run();
		const text = typeof value === "string" ? value : boundedJson(value);
		if (text.startsWith("{")) {
			const parsed: unknown = JSON.parse(text);
			if (
				parsed &&
				typeof parsed === "object" &&
				"ok" in parsed &&
				parsed.ok === false &&
				"error" in parsed &&
				parsed.error &&
				typeof parsed.error === "object" &&
				"message" in parsed.error
			) {
				throw Object.assign(
					new Error(String(parsed.error.message)),
					parsed.error,
				);
			}
		}
		return {
			output: [{ type: "text" as const, text }],
			structuredOutput: text,
		};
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

			const clientFor = (api: ToolExecutionApi, context: Context) =>
				new SitesClient({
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
							return documentation("index", client);
						context.abortSignal?.throwIfAborted();
						if (!(api.env instanceof NodeExecutionEnv))
							throw new Error(
								"ChatGPT Sites requires a local Node execution environment.",
							);
						return call(
							args,
							client,
							api.env.cwd,
							createNativeSitesProjectCapability(api.env),
							context,
						);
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
						documentation(args.topic, clientFor(api, context)),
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
