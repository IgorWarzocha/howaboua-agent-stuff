// Headers and variables as Secrets keeps them.
import {
	type Context,
	invalid,
	type Reference,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import type { McpServerId } from "../contract.ts";
import { messages } from "../messages.ts";
import type { RoamContext } from "../plugin.ts";
import { nameProblem, type SentValues } from "../sent-values.ts";
import { removeRetired } from "./sign-in.ts";
import { McpStore } from "./store.ts";

type Vault = Reference<typeof Secrets>;

/** `token` is `""` when there are none. */
export async function readValues(
	secrets: Vault,
	thing: ThingId,
	token: string,
	context: Context,
): Promise<SentValues> {
	if (!token) return {};
	return withSecret(
		secrets,
		{ thing, token },
		(bytes) => JSON.parse(new TextDecoder().decode(bytes)) as SentValues,
		context,
	);
}

/** Answers their token, `""` for none. */
async function keepValues(
	secrets: Vault,
	thing: ThingId,
	values: SentValues,
	context: Context,
): Promise<string> {
	if (Object.keys(values).length === 0) return "";
	const value = new TextEncoder().encode(JSON.stringify(values));
	try {
		return await secrets.put({ thing, value }, context);
	} finally {
		value.fill(0);
	}
}

/** `token` when it already holds these values, else a new one. */
export async function sameOrNew(
	secrets: Vault,
	thing: ThingId,
	values: SentValues,
	token: string,
	context: Context,
): Promise<string> {
	const kept = await readValues(secrets, thing, token, context);
	return JSON.stringify(kept) === JSON.stringify(values)
		? token
		: keepValues(secrets, thing, values, context);
}

/** Changes what a server somebody made gets. */
export async function changeValues(
	server: McpServerId,
	{ remove, set }: { readonly set: SentValues; readonly remove: string[] },
	ctx: RoamContext,
): Promise<void> {
	const store = await ctx.get(McpStore, {});
	const secrets = await ctx.get(Secrets, {});
	const stored = await store.servers.get(server, ctx);
	if (!stored?.transport) throw invalid("args", "mcp: the server is gone");
	const { transport, values } = stored;
	for (const name of Object.keys(set)) {
		const problem = nameProblem(transport.kind, name);
		if (problem)
			throw invalid("args", `mcp: ${name} can't be used`, {
				message: messages.message(problem, name),
			});
	}
	const next = { ...(await readValues(secrets, server, values.token, ctx)) };
	for (const name of [...remove, ...Object.keys(set)])
		for (const old of Object.keys(next))
			// Header names don't tell upper from lower case.
			if (
				old === name ||
				(transport.kind === "http" && old.toLowerCase() === name.toLowerCase())
			)
				delete next[old];
	Object.assign(next, set);
	const token = await keepValues(secrets, server, next, ctx);
	const kept = await store.setValues(
		{
			server,
			names: Object.keys(next),
			token,
			before: values.token,
			transport,
		},
		ctx,
	);
	if (!kept) {
		if (token) await secrets.remove({ thing: server, token }, ctx);
		throw invalid("args", "mcp: the server changed meanwhile", {
			message: messages.message("changedMeanwhile"),
		});
	}
	await removeRetired(server, ctx);
}
