import {
	agentTool,
	contribute,
	defineFacet,
	described,
	obj,
	opt,
	str,
	withTicks,
	arr,
	num,
	oneOf,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	againWhen,
	defineTool,
	type InterfaceHeld,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { authorizeCodex } from "./auth.ts";
import { WebSettingsKind } from "./contract.ts";
import { webPlugin } from "./plugin.ts";
import { ProviderDoc } from "@earendil-works/pi-roam/v1/worker";
import { ChatGptCloudflareCookieStore } from "./cloudflare-cookies.ts";
import { search } from "./search.ts";
import { WEB_SEARCH_MAX_RESPONSE_BYTES } from "./shared/request.ts";
import { sources } from "./sources.ts";

const query = obj(
	{
		q: str(),
		recency: opt(described(num(), "Days")),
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
					{ ref_id: described(str(), "ref_id or URL"), lineno: opt(num()) },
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
			if (!use.enabled.value) return { again };

			const name = agentTool(WebSettingsKind.name, "run");
			const tool = defineTool({
				name,
				description: "Search/open web",
				subject: (_args, result) => {
					const data = result?.structuredOutput;
					return {
						sources: sources(
							data && typeof data === "object" && !Array.isArray(data)
								? data.search_results
								: undefined,
							1024,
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
				description: "Search and browse the web with Codex",
				tools: [tool],
				prompt: [
					{
						key: "web_refs",
						render: () =>
							"Navigate with returned ref_ids. Cite only Markdown links to result URLs.",
					},
				],
				again,
			};
		});
	});
});
