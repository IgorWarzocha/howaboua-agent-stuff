// Keeping and dropping a server's sign-in.
import {
	invalid,
	type JsonValue,
	type PersonId,
	reportError,
} from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import type { McpServerId } from "../contract.ts";
import { messages } from "../messages.ts";
import type { RoamContext } from "../plugin.ts";
import { MCP_FLOW } from "../sign-in-methods.ts";
import { type Credential, keptCredential } from "./credential.ts";
import { McpStore } from "./store.ts";

/** Keeps a person's finished sign-in for the server it was started for. */
export async function keepSignIn(
	server: McpServerId,
	person: PersonId,
	attempt: AttemptId,
	ctx: RoamContext,
): Promise<void> {
	const { metadata: url, token } = await saveSignInCredential(
		{ person, attempt, flow: MCP_FLOW, thing: server, binding: "thing" },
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
	const store = await ctx.get(McpStore, {});
	if (!(await store.setToken({ server, token, url }, ctx))) {
		const secrets = await ctx.get(Secrets, {});
		await secrets.remove({ thing: server, token }, ctx).catch(() => undefined);
		throw invalid("args", "mcp: the server's address changed", {
			message: messages.message("addressChanged"),
		});
	}
	await removeRetired(server, ctx);
}

export async function dropSignIn(
	server: McpServerId,
	ctx: RoamContext,
): Promise<void> {
	await (await ctx.get(McpStore, {})).dropToken({ server }, ctx);
	await removeRetired(server, ctx);
}

/** Takes replaced sign-ins out of Secrets. One that can't go now goes with the next change. */
export async function removeRetired(
	server: McpServerId,
	ctx: RoamContext,
): Promise<void> {
	try {
		const store = await ctx.get(McpStore, {});
		const tokens = (await store.servers.get(server, ctx))?.retired ?? [];
		if (tokens.length === 0) return;
		const secrets = await ctx.get(Secrets, {});
		for (const token of tokens)
			await secrets.remove({ thing: server, token }, ctx);
		await store.forgetTokens({ server, tokens }, ctx);
	} catch (error) {
		reportError(`mcp: old sign-ins of ${server} stay for now`, error, ctx);
	}
}
