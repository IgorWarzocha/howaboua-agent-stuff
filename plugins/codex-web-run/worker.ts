import {
	OPEN_TARGET,
	RECENCY_UNIT,
	WEB_DESCRIPTION,
	WEB_REFS,
} from "./shared/tool-copy.ts";
import {
	agentTool,
	arr,
	bool,
	contribute,
	defineFacet,
	described,
	num,
	obj,
	oneOf,
	opt,
	str,
	unknown,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	againWhen,
	answered,
	defineTool,
	type InterfaceHeld,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { authorizeCodex } from "./auth.ts";
import { WebSettingsKind } from "./contract.ts";
import { webPlugin } from "./plugin.ts";
import { PccToolPresentation } from "./shared/roam-pcc/tool-presentation.ts";
import { ProviderDoc } from "@earendil-works/pi-roam/v1/worker";
import { ChatGptCloudflareCookieStore } from "./shared/codex-http/cloudflare-cookies.ts";
import { search } from "./search.ts";
import { WEB_SEARCH_MAX_RESPONSE_BYTES } from "./shared/request.ts";
import { sources } from "./sources/links.ts";
import { activity } from "./sources/activity.ts";

const query = obj(
	{
		q: str(),
		recency: opt(described(num(), RECENCY_UNIT)),
		domains: opt(arr(str())),
	},
	{ open: true },
);
const parameters = obj(
	{
		search_query: opt(arr(query)),
		image_query: opt(arr(query)),
		open: opt(
			arr(
				obj(
					{ ref_id: described(str(), OPEN_TARGET), lineno: opt(num()) },
					{ open: true },
				),
			),
		),
		click: opt(arr(obj({ ref_id: str(), id: num() }, { open: true }))),
		find: opt(arr(obj({ ref_id: str(), pattern: str() }, { open: true }))),
		response_length: opt(oneOf("short", "medium", "long")),
		settings: opt(
			obj(
				{ search_context_size: opt(oneOf("low", "medium", "high")) },
				{ open: true },
			),
		),
	},
	{ open: true },
);
export default defineFacet((host) => {
	const name = agentTool(WebSettingsKind.name, "run");
	const statusName = agentTool(WebSettingsKind.name, "status");
	contribute(host, webPlugin.id("pcc-tools"), (part) => {
		part.contribute(PccToolPresentation, {
			[name]: { alias: "web__run", exposure: "direct" },
			[statusName]: { alias: "web_run_status", exposure: "deferred" },
		});
	});
	contribute(host, webPlugin.id("worker"), (object) => {
		const jars = new Map<string, ChatGptCloudflareCookieStore>();
		let providers: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		thingHarness(object, ModelProvider, (things) => {
			providers = things;
			return {};
		});
		thingHarness(object, WebSettingsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest ? withTicks(nearest.ref, "use") : undefined;
			if (!use) return {};
			const again = againWhen([use.enabled], (v) => v);
			const statusTool = defineTool({
				name: statusName,
				description:
					"Read effective Codex Web Run settings and whether a signed-in OpenAI Codex OAuth provider is ready in this place.",
				parameters: obj({}),
				structuredOutputSchema: obj({
					enabled: bool(),
					model: str(),
					codexReady: bool(),
				}),
				replay: "safe",
				async execute() {
					const codexReady = providers.some(
						(item) =>
							item.granted.has("use") &&
							item.ref.state.value.kind === "live" &&
							item.ref.info.value.providerType === "openai-codex" &&
							item.ref.info.value.method === "oauth" &&
							item.ref.info.value.status === "signedIn",
					);
					return answered({
						enabled: use.enabled.value,
						model: use.model.value,
						codexReady,
					});
				},
			});
			if (!use.enabled.value)
				return {
					description: "Codex web and image search, page navigation",
					tools: [statusTool],
					again,
				};

			const tool = defineTool({
				name,
				description: WEB_DESCRIPTION,
				subject: (args, result) => {
					const data = result?.structuredOutput;
					const summary = activity(args);
					return {
						...summary,
						sources: sources(
							data && typeof data === "object" && !Array.isArray(data)
								? data["search_results"]
								: undefined,
							1024 - JSON.stringify(summary).length,
						),
					};
				},
				parameters,
				structuredOutputSchema: unknown(),
				replay: "unsafe",
				outputLimits: {
					maxBytes: WEB_SEARCH_MAX_RESPONSE_BYTES,
					maxLines: Number.MAX_SAFE_INTEGER,
				},
				async execute(args, api, context) {
					context.abortSignal?.throwIfAborted();
					const provider = await authorizeCodex(providers, api, context);
					const state = await api.snapshot(
						ProviderDoc,
						api.conversationId,
						context,
					);
					const sessionId =
						state?.sessionId ??
						(await api.commit(
							async (tx) =>
								(await tx.doc(ProviderDoc, api.conversationId)).sessionId,
							context,
						));
					const key = JSON.stringify([
						provider.providerId,
						provider.accountId,
						provider.searchUrl,
					]);
					let jar = jars.get(key);
					if (!jar) {
						jar = new ChatGptCloudflareCookieStore();
						jars.set(key, jar);
					}
					const { text, details } = await search(
						args,
						sessionId,
						use.model.value,
						provider,
						jar,
						context,
					);
					return {
						output: [{ type: "text" as const, text }],
						structuredOutput: details,
						details: { webRun: details },
					};
				},
			});
			return {
				description: "Codex web and image search, page navigation",
				tools: [tool, statusTool],
				prompt: [
					{
						key: "web_refs",
						render: () => WEB_REFS,
					},
				],
				again,
			};
		});
	});
});
