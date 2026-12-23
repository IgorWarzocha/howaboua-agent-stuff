// A server of an mcp.json file where a session works. Its requests leave from that machine, and its program runs there.
import { forbidden, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	givesTo,
	StreamableHttpTransport,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	machineAvailable,
	machineFetch,
} from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { messages } from "../messages.ts";
import type { LinkSelf } from "../plugin.ts";
import { signedInProvider } from "./credential.ts";
import { McpFilesStore } from "./files-store.ts";
import type { LinkSource } from "./link-source.ts";
import { readValues } from "./kept-values.ts";
import { hasValues, ownSiteFetch } from "./own-site-fetch.ts";
import { RelayTransport } from "./program-relay.ts";
import type { FileLinkOwner } from "../session-files.ts";

export function fileSource(
	self: LinkSelf,
	link: string,
	{ files, session }: FileLinkOwner,
): LinkSource {
	const store = self.get(McpFilesStore, {});
	const secrets = self.get(Secrets, {});
	const things = self.get(Things, {});
	const machines = self.registry(MachineConnections);
	// A session's workspace has the session's id.
	const workspace = session as string as WorkspaceId;
	const agents = { kind: "agent", session } as const;
	const given = givesTo(self, workspace, agents);
	const kept = store.files.at(files);
	const own = () => store.links.value[link];
	return {
		saved: self.derive([store.links, kept], ([links, saved]) => {
			const server = links[link];
			return {
				target: server ? `${server.key} ${server.url} ${server.version}` : null,
				label: server?.name ?? "The server",
				token: (server && saved.signIns[server.key]) ?? "",
				values: server?.values ?? "",
				skills: (server && saved.skills[server.key]) ?? {},
				subscriptions: server?.subscriptions ?? [],
				timeoutMs: server?.timeoutMs ?? 0,
			};
		}),
		allowed: given,
		blocked: () => {
			const server = own();
			if (!server || machineAvailable(agents, given.value[server.machine]))
				return undefined;
			const message = messages.message("noMachine");
			return {
				problem: { message, details: "" },
				error: () =>
					forbidden("mcp: the agents can't work on the server's machine", {
						message,
					}),
			};
		},
		open: async ({ token }, onChallenge, context) => {
			const server = own();
			if (!server) throw new Error("mcp.json no longer has this server");
			const { machine, url } = server;
			if (!url)
				return {
					provider: undefined,
					fetch: undefined,
					transport: () => new RelayTransport(session, link),
				};
			const values = await readValues(secrets, files, server.values, context);
			const plain = machineFetch(
				things,
				() => machines.value,
				workspace,
				machine,
			) as typeof globalThis.fetch;
			const fetch = hasValues(values) ? ownSiteFetch(plain) : plain;
			const provider = token
				? signedInProvider(secrets, files, token, {
						url,
						onChallenge,
						fetch: plain,
					})
				: undefined;
			return {
				provider,
				fetch,
				transport: (tapped) =>
					new StreamableHttpTransport({
						url,
						fetch: tapped,
						headers: values,
						...(provider ? { authProvider: provider } : {}),
					}),
			};
		},
		approveSkill: async (uri, version, context) => {
			const server = own();
			if (server)
				await store.approveSkill(
					{ files, key: server.key, uri, version },
					context,
				);
		},
		saveSubscription: (subscription, added, context) =>
			store.saveSubscription({ link, subscription, added }, context),
		removeSubscription: (id, context) =>
			store.removeSubscription({ link, id }, context),
	};
}
