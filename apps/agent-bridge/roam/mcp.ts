// The door for agents that connect over HTTP, such as Grok Bots. One request, one answer, nothing kept in between.
import { invalidArguments, schema } from "../mcp/schema.ts";
import { type Data, record, type Result } from "../relay/protocol.ts";
import type { Reply } from "./seats.ts";
import { toolsFor } from "./tools.ts";

const VERSIONS = ["2025-03-26", "2025-06-18", "2025-11-25"];
/** A connection has one owner: whoever holds its key. */
const OWNER = "private";
const serverInfo = { name: "roam", version: "1.0.0" };
const listCache = { ttlMs: 0, cacheScope: "private" };
export const EVENT = "roam.activity" as const;
/** For an agent that subscribes, such as ChatGPT Dot. */
export const event = {
	name: EVENT,
	description: "Something new for you in Roam → roam_read",
	delivery: ["webhook"],
	inputSchema: schema({}),
	payloadSchema: schema({ id: { type: "string" } }),
};

export type Ask = (
	guest: string,
	tool: string,
	args: Record<string, unknown>,
) => Promise<Reply>;

/** Checks a call against what this connection may do, then runs it. */
export async function call(
	guests: readonly string[],
	name: unknown,
	input: unknown,
	ask: Ask,
): Promise<Reply> {
	const tool = toolsFor(guests).find((item) => item.name === name);
	if (!tool) return { error: "Unknown tool" };
	const args = input === undefined ? {} : input;
	if (!record(args) || invalidArguments(tool.inputSchema, args))
		return { error: "Invalid arguments" };
	const { guest = guests[0], ...rest } = args;
	try {
		return await ask(String(guest), tool.name, rest);
	} catch {
		return { error: "Roam unavailable. A send may have arrived: read first" };
	}
}

/** Undefined for a notification, which gets no answer. */
export async function answer(
	body: unknown,
	guests: readonly string[],
	ask: Ask,
	/** Not given: this connection is woken another way. */
	inbox?: (path: string, data: Data) => Promise<Result>,
) {
	const capabilities = { tools: {}, ...(inbox ? { events: {} } : {}) };
	const rpc = record(body) ? body : {};
	const { id, method } = rpc;
	const send = (fields: object) => ({
		jsonrpc: "2.0",
		id: id ?? null,
		...fields,
	});
	const fail = (code: number, message: string) =>
		send({ error: { code, message } });
	const done = (result: object) =>
		send({ result: { resultType: "complete", ...result } });
	if (rpc.jsonrpc !== "2.0" || typeof method !== "string")
		return fail(-32600, "Invalid request");
	if (id === undefined) return;
	if (typeof id !== "string" && typeof id !== "number")
		return fail(-32600, "Invalid request");
	const params = record(rpc.params) ? rpc.params : {};
	switch (method) {
		case "initialize": {
			const asked = String(params.protocolVersion);
			return send({
				result: {
					protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS.at(-1),
					serverInfo,
					capabilities,
				},
			});
		}
		case "ping":
			return send({ result: {} });
		case "server/discover":
			return done({
				serverInfo,
				supportedVersions: ["2026-07-28"],
				capabilities,
			});
		case "tools/list":
			return done({
				...listCache,
				tools: toolsFor(guests),
			});
		case "tools/call": {
			const reply = await call(guests, params.name, params.arguments, ask);
			const failed = "error" in reply;
			return done({
				content: [{ type: "text", text: failed ? reply.error : reply.text }],
				isError: failed,
			});
		}
		case "events/list":
			return done({ ...listCache, events: inbox ? [event] : [] });
		case "events/subscribe":
		case "events/unsubscribe": {
			const { mode, url, secret } = record(params.delivery)
				? params.delivery
				: {};
			const subscribe = method === "events/subscribe";
			if (
				!inbox ||
				params.name !== EVENT ||
				(params.arguments !== undefined &&
					(!record(params.arguments) ||
						invalidArguments(event.inputSchema, params.arguments))) ||
				mode !== "webhook" ||
				typeof url !== "string" ||
				!url.startsWith("https://") ||
				(subscribe &&
					(typeof secret !== "string" || !secret.startsWith("whsec_")))
			)
				return fail(-32602, "Invalid event subscription");
			const [status, result] = await inbox(
				subscribe ? "/subscribe" : "/unsubscribe",
				subscribe ? { owner: OWNER, url, secret } : { owner: OWNER, url },
			);
			if (status === 200) return done(result ?? {});
			return status === 422
				? send({
						error: {
							code: -32015,
							message: "CallbackEndpointError",
							data: { reason: "challenge_failed" },
						},
					})
				: fail(-32603, "Subscription failed");
		}
		default:
			return fail(-32601, "Unknown method");
	}
}
