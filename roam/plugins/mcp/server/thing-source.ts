// A server somebody made, or one of this Pi's own mcp.json. It is reached from this machine.
import {
	blockMessage,
	policyRefusal,
	ServerRuntime,
	StdioTransport,
	StreamableHttpTransport,
	ThingBlocks,
} from "@earendil-works/pi-roam/v1/server";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { type McpServerId, McpServerKind } from "../contract.ts";
import type { LinkSelf } from "../plugin.ts";
import { signedInProvider } from "./credential.ts";
import type { LinkSource } from "./link-source.ts";
import { readValues } from "./kept-values.ts";
import { McpJsonValues } from "./mcp-json-values.ts";
import { hasValues, ownSiteFetch } from "./own-site-fetch.ts";
import { blockOf } from "./runs.ts";
import { McpStore } from "./store.ts";

export function thingSource(self: LinkSelf, server: McpServerId): LinkSource {
	const store = self.get(McpStore, {});
	const secrets = self.get(Secrets, {});
	const runtime = self.registry(ServerRuntime);
	const stored = store.servers.at(server);
	const inFile = self.get(McpJsonValues, {}).servers;
	const fromFile = () => inFile.value[server];
	const { judged } = self.get(ThingBlocks, {
		thing: server,
		kind: McpServerKind.name,
	});
	return {
		saved: self.derive([stored, inFile], ([value, files]) => ({
			target: value.transport && JSON.stringify(value.transport),
			label: value.alias || "The server",
			token: value.token,
			values: files[server]
				? JSON.stringify(files[server])
				: value.values.token,
			skills: value.skills,
			subscriptions: value.subscriptions,
			timeoutMs: 0,
		})),
		allowed: judged,
		blocked: () => {
			const { transport } = stored.value;
			const block = transport && blockOf(judged.value, transport);
			return block
				? {
						problem: { message: blockMessage(block), details: block.reason },
						error: () => policyRefusal(McpServerKind.name, block),
					}
				: undefined;
		},
		open: async ({ token }, onChallenge, context) => {
			const { transport } = stored.value;
			if (!transport) throw new Error("No address yet");
			const values =
				fromFile() ??
				(await readValues(secrets, server, stored.value.values.token, context));
			if (transport.kind === "stdio")
				return {
					provider: undefined,
					fetch: undefined,
					transport: () =>
						new StdioTransport({
							command: transport.command,
							args: transport.args,
							env: values,
							cwd: transport.folder ?? runtime.value.home,
							stderr: "pipe",
						}),
				};
			const { url } = transport;
			const provider = token
				? signedInProvider(secrets, server, token, { url, onChallenge })
				: undefined;
			return {
				provider,
				fetch: hasValues(values) ? ownSiteFetch(globalThis.fetch) : undefined,
				transport: (fetch) =>
					new StreamableHttpTransport({
						url,
						fetch,
						headers: values,
						...(provider ? { authProvider: provider } : {}),
					}),
			};
		},
		approveSkill: (uri, version, context) =>
			store.approveSkill({ server, uri, version }, context),
		saveSubscription: (subscription, added, context) =>
			store.saveSubscription({ server, subscription, added }, context),
		removeSubscription: (id, context) =>
			store.removeSubscription({ server, id }, context),
	};
}
