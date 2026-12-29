// The mcp.json kind: which files are used, and the sign-ins to their servers.
import {
	type Caller,
	forbidden,
	invalid,
	type JsonValue,
	reportError,
} from "@earendil-works/pi-roam/v1";
import { Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	CredentialSignIns,
	saveSignInCredential,
} from "@earendil-works/pi-roam/v1/server/auth";
import {
	checkMachine,
	machineAnswer,
} from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	FIRST_SWITCHES,
	type McpFilesId,
	McpFilesKind,
	SWITCHES,
} from "../files-kind.ts";
import type { RoamContext, RoamFacetHost } from "../plugin.ts";
import { fileLinkOwner } from "../session-files.ts";
import { MCP_FILES_FLOW } from "../sign-in-methods.ts";
import { type Credential, keptCredential } from "./credential.ts";
import { McpFilesStore } from "./files-store.ts";

export function personOf(caller: Caller) {
	if (caller.kind !== "person")
		throw forbidden("mcp: only a person signs in to a server");
	return caller.person;
}

/** Takes replaced sign-ins out of Secrets. One that can't go now goes with the next change. */
async function removeRetired(files: McpFilesId, ctx: RoamContext) {
	try {
		const store = await ctx.get(McpFilesStore, {});
		const tokens = (await store.files.get(files, ctx))?.retired ?? [];
		if (tokens.length === 0) return;
		const secrets = await ctx.get(Secrets, {});
		for (const token of tokens)
			await secrets.remove({ thing: files, token }, ctx);
		await store.forgetTokens({ files, tokens }, ctx);
	} catch (error) {
		reportError(`mcp: old sign-ins of ${files} stay for now`, error, ctx);
	}
}

const WRITTEN = { kind: "written" } as const;

export function serveFiles(host: RoamFacetHost): void {
	thingServer(host, McpFilesKind, {
		implement: ({ caller, self, thing: files, workspace }) => {
			const store = self.get(McpFilesStore, {});
			const kept = store.files.at(files);
			return {
				machineFile: () =>
					self.derive([kept], ([value]) => value.switches.machineFile),
				projectFile: () =>
					self.derive([kept], ([value]) => value.switches.projectFile),
				signedIn: () =>
					self.derive([kept], ([value]) => Object.keys(value.signIns)),
				set: async (switches, ctx) => {
					await store.set({ files, switches }, ctx);
					return null;
				},
				startSignIn: async ({ link, method }, ctx) => {
					const person = personOf(caller);
					const server = store.links.value[link];
					if (!server?.url || fileLinkOwner(link)?.files !== files)
						throw invalid("args", "mcp: no such server");
					const { machine } = server;
					const things = await ctx.get(Things, {});
					checkMachine(
						machine,
						caller,
						await machineAnswer(things, workspace, machine, caller, ctx),
					);
					const sign = await ctx.get(CredentialSignIns, { person });
					const { admittedOrigin } = ctx;
					return sign.start(
						{
							flow: MCP_FILES_FLOW,
							method,
							thing: files,
							target: { key: server.key, value: link },
							...(admittedOrigin === undefined
								? {}
								: { browserOrigin: admittedOrigin }),
						},
						ctx,
					);
				},
				signIn: async ({ attempt }, ctx) => {
					const { metadata: key, token } = await saveSignInCredential(
						{
							person: personOf(caller),
							attempt,
							flow: MCP_FILES_FLOW,
							thing: files,
							binding: "thing",
						},
						(value) => {
							// Only this plugin's flow makes the value.
							const credential = value as unknown as Credential;
							return {
								value: keptCredential(credential) as unknown as JsonValue,
								metadata: credential.url,
							};
						},
						ctx,
					);
					await store.setSignIn({ files, key, token }, ctx);
					await removeRetired(files, ctx);
					return null;
				},
				signOut: async ({ key }, ctx) => {
					personOf(caller);
					await store.dropSignIn({ files, key }, ctx);
					await removeRetired(files, ctx);
					return null;
				},
			};
		},
		making: async ({ input, thing: files }, ctx) => {
			await (
				await ctx.get(McpFilesStore, {})
			).set({ files, switches: input }, ctx);
		},
		deleted: async (files, ctx) => {
			await (await ctx.get(McpFilesStore, {})).clear({ files }, ctx);
		},
		policy: {
			value: {
				fields: SWITCHES,
				read: async (files, ctx) => {
					const store = await ctx.get(McpFilesStore, {});
					return (
						(await store.files.get(files, ctx))?.switches ?? FIRST_SWITCHES
					);
				},
				apply: async (files, switches, ctx) => {
					await (
						await ctx.get(McpFilesStore, {})
					).set({ files, switches }, ctx);
					return {
						...(switches.machineFile === undefined
							? {}
							: { machineFile: WRITTEN }),
						...(switches.projectFile === undefined
							? {}
							: { projectFile: WRITTEN }),
					};
				},
			},
			lock: { withholds: ["edit"] },
		},
	});
}
