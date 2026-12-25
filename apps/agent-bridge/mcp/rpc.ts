import { ownerActions } from "./actions.ts";
import { callRoam, roamTools } from "./roam.ts";
import { invalidArguments } from "./schema.ts";
import { enabled, events, eventTools } from "./connectors.ts";
import { callGateway } from "./gateway.ts";
import { herdrTools } from "./herdr.ts";
import {
	authenticatedPost,
	object,
	post,
	relay,
	relayFields,
	type Fields,
	type PluginEnv,
} from "./relay.ts";

const serverInfo = { name: "agent-bridge", version: "1.0.0" };
const capabilities = { tools: {}, events: {} };
const listCache = { ttlMs: 0, cacheScope: "private" };

export async function handle(body: unknown, env: PluginEnv) {
	const rpc = object(body) ? body : null;
	const id = rpc?.id;
	const send = (fields: Fields) => ({
		jsonrpc: "2.0",
		id: id ?? null,
		...fields,
	});
	const fail = (code: number, message: string, data?: Fields) =>
		send({ error: { code, message, data } });
	const done = (result: Fields) =>
		send({ result: { resultType: "complete", ...result } });
	if (rpc?.jsonrpc !== "2.0" || typeof rpc.method !== "string")
		return fail(-32600, "Invalid request");
	if (id === undefined) return;
	if (typeof id !== "string" && typeof id !== "number")
		return fail(-32600, "Invalid request");
	const { method } = rpc;
	const p = object(rpc.params) ? rpc.params : {};
	if (method === "initialize") {
		const version = p.protocolVersion;
		return send({
			result: {
				protocolVersion:
					version === "2025-03-26" || version === "2025-06-18"
						? version
						: "2025-11-25",
				serverInfo,
				capabilities,
			},
		});
	}
	if (method === "ping") return send({ result: {} });
	if (method === "server/discover")
		return done({
			serverInfo,
			supportedVersions: ["2026-07-28"],
			capabilities,
		});
	const connectors = enabled(env);
	const manual = ownerActions(env);
	const entries: Array<
		| ReturnType<typeof eventTools>[number]
		| ReturnType<typeof herdrTools>[number]
		| ReturnType<typeof roamTools>[number]
		| (typeof manual)[number]
	> = [
		...eventTools(connectors),
		...herdrTools(env),
		...roamTools(env),
		...manual,
	];
	if (method === "tools/list")
		return done({ ...listCache, tools: entries.map(({ tool }) => tool) });
	if (method === "events/list")
		return done({ ...listCache, events: events(connectors) });
	const args =
		p.arguments === undefined
			? {}
			: object(p.arguments)
				? p.arguments
				: undefined;
	if (method === "tools/call") {
		const entry = entries.find(({ tool }) => tool.name === p.name);
		const action = manual.some((item) => item === entry);
		const result = (text: string, isError = false) =>
			done({ content: [{ type: "text", text }], isError });
		if (!entry) return result("Unknown tool", true);
		const { tool, path: relayPath, failure } = entry;
		if (!args || invalidArguments(tool.inputSchema, args))
			return result(
				"label" in entry
					? "Invalid " + entry.label + " tool or arguments"
					: "Invalid arguments",
				true,
			);
		try {
			if ("gatewayToken" in entry)
				return done(
					await callGateway(
						env.DOT_HERDR_GATEWAY_URL,
						entry,
						args,
						connectors.some(({ event }) => event === "herdr.activity"),
					),
				);
			if ("roam" in entry) {
				const { text, isError } = await callRoam(env, tool.name, args);
				return result(text, isError);
			}
			if (relayPath === "watches") {
				const { action, minutes } = args;
				if (
					(action === "poll" && minutes === undefined) ||
					(minutes !== undefined && action !== "poll" && action !== "add") ||
					(typeof minutes === "number" && minutes > 0 && minutes < 5)
				)
					return result(
						"Use minutes only for poll or add: 0 or at least 5.",
						true,
					);
				const data = await authenticatedPost(
					env.DOT_GITHUB_URL,
					env.DOT_GITHUB_MANAGEMENT_TOKEN,
					"watches",
					tool.annotations.readOnlyHint ? { action: "list" } : args,
				);
				return result(JSON.stringify(data));
			}
			if (relayPath === "wake_words") {
				const { platform, ...payload } = args;
				const token =
					platform === "whatsapp"
						? env.DOT_WHATSAPP_MANAGEMENT_TOKEN
						: env.DOT_RELAY_TOKEN;
				if (!token) return result(failure, true);
				const response = await post(
					env.DOT_RELAY_URL,
					platform + "/wake_words",
					payload,
					token,
				);
				const data = relayFields(await response.json());
				if (response.status === 400 && typeof data.error === "string")
					return result(data.error, true);
				return response.ok
					? result(JSON.stringify(data))
					: result(failure, true);
			}
			const response = await relay(env, relayPath, args);
			if (action) return result(JSON.stringify(response));
			const data = relayFields(response);
			return result(
				JSON.stringify(
					tool.annotations.readOnlyHint
						? { id: data.id, text: data.text }
						: { ok: data.ok },
				),
			);
		} catch {
			return result(failure, true);
		}
	}
	const owner = env.DOT_OWNER_ID?.trim() || "private";
	if (method !== "events/subscribe" && method !== "events/unsubscribe")
		return fail(-32601, "Unknown method");
	const { mode, url, secret } = object(p.delivery) ? p.delivery : {};
	const subscribe = method === "events/subscribe";
	const connector = connectors.find(({ event }) => p.name === event);
	if (
		!connector ||
		!args ||
		Object.keys(args).length ||
		mode !== "webhook" ||
		typeof url !== "string" ||
		!url.startsWith("https://") ||
		(subscribe && (typeof secret !== "string" || !secret.startsWith("whsec_")))
	) {
		return fail(-32602, "Invalid event subscription");
	}
	try {
		return done(
			relayFields(
				await authenticatedPost(
					env[connector.base],
					env[connector.token],
					connector.prefix + (subscribe ? "subscribe" : "unsubscribe"),
					subscribe ? { owner, url, secret } : { owner, url },
				),
			),
		);
	} catch (error) {
		const challenge =
			error instanceof Error && error.message === "challenge_failed";
		return challenge
			? fail(-32015, "CallbackEndpointError", { reason: "challenge_failed" })
			: fail(-32603, connector.label + " relay unavailable");
	}
}
