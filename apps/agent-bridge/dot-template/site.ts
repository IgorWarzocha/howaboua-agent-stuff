import { invalidArguments, ownerActions, roomPath } from "./actions.ts";
import { enabled, events, eventTools } from "./connectors.ts";
import {
	delegateFailureResponse,
	delegateGatewayResponse,
	delegateOutboxResponse,
	gatewayUnavailableResponse,
	herdrOwnerTools,
	herdrReadTools,
} from "./herdr.ts";
import {
	deliver,
	drain,
	enqueue,
	OutboxError,
	type OutboxDB,
} from "./outbox.ts";

export interface SiteEnv {
	HERDR_OUTBOX?: OutboxDB;
	DOT_OWNER_EMAIL?: string;
	DOT_SITE_MODE?: string;
	DOT_RELAY_URL?: string;
	DOT_RELAY_TOKEN?: string;
	DOT_GITHUB_URL?: string;
	DOT_GITHUB_TOKEN?: string;
	DOT_GITHUB_MANAGEMENT_TOKEN?: string;
	DOT_GITHUB_COMMENTS?: string;
	DOT_HERDR_URL?: string;
	DOT_HERDR_TOKEN?: string;
	DOT_HERDR_GATEWAY_URL?: string;
	DOT_HERDR_READ_TOKEN?: string;
	DOT_HERDR_DELEGATE_TOKEN?: string;
	DOT_WHATSAPP_TOKEN?: string;
	DOT_WHATSAPP_MANAGEMENT_TOKEN?: string;
	DISCORD_ROOM_URL?: string;
	DISCORD_ROOM_TOKEN?: string;
}

type Fields = Record<string, unknown>;
export function post(
	base: string | undefined,
	path: string,
	payload: Fields,
	token?: string,
) {
	if (!base) throw Error("Missing relay URL");
	const url = new URL(base);
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.search ||
		url.hash
	)
		throw Error("Expected a trusted HTTPS relay base URL");
	url.pathname = url.pathname.replace(/\/$/, "") + "/" + path;
	const headers = new Headers({ "content-type": "application/json" });
	if (token) headers.set("authorization", "Bearer " + token);
	return fetch(url, {
		method: "POST",
		redirect: token ? "manual" : "error",
		signal: AbortSignal.timeout(12000),
		headers,
		body: JSON.stringify(payload),
	});
}

async function relay(env: SiteEnv, path: string, payload: Fields) {
	const room = roomPath(path);
	const token = room
		? env.DISCORD_ROOM_TOKEN
		: path.startsWith("whatsapp/")
			? env.DOT_WHATSAPP_TOKEN
			: env.DOT_RELAY_TOKEN;
	return authenticatedPost(
		room ? env.DISCORD_ROOM_URL : env.DOT_RELAY_URL,
		token,
		path,
		payload,
	);
}

async function authenticatedPost(
	base: string | undefined,
	token: string | undefined,
	path: string,
	payload: Fields,
) {
	if (!token) throw Error("offline");
	const response = await post(base, path, payload, token);
	if (!response.ok)
		throw Error(response.status === 422 ? "challenge_failed" : "offline");
	return response.json();
}

function relayFields(data: unknown) {
	if (!object(data)) throw Error("Invalid relay response");
	return data;
}

async function page(env: SiteEnv) {
	const rows = await Promise.all(
		enabled(env).map(async ({ label, key, event, prefix, base, token }) => {
			let state = "Relay not configured";
			if (env[base]) {
				try {
					const { subscriptions } = relayFields(
						await authenticatedPost(
							env[base],
							env[token],
							prefix + "status",
							{},
						),
					);
					state =
						typeof subscriptions === "number" && subscriptions > 0
							? "Subscribed"
							: "No subscription";
				} catch {
					state = "Relay unavailable";
				}
			}
			return `<section class="${key}"><div><b>${label}</b><code>${event}</code></div><span>${state}</span></section>`;
		}),
	);
	return new Response(
		`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>dot-connectors</title>
<style>
body{background:#101215;color:#f6f5ef;font:16px system-ui;margin:0;display:grid;min-height:100svh;place-items:center}
main{width:min(88%,580px)}h1{letter-spacing:-.055em;font-size:clamp(32px,7vw,52px)}
section{background:#1a1d23;border:1px solid #343941;border-radius:18px;padding:22px}
section{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
section+section{margin-top:12px}
code{display:block;margin-top:6px;color:#a8b4d7}span{color:#dedabf}
b:before{content:"";display:inline-block;border-radius:50%;background:#8892ff;width:12px;height:12px;margin-right:12px}
.whatsapp b:before{background:#5dde99}
</style><main><h1>dot-connectors</h1>${rows.join("")}</main></html>`,
		{
			headers: {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "private, no-store",
			},
		},
	);
}

export const object = (value: unknown): value is Fields =>
	value !== null && typeof value === "object" && !Array.isArray(value);
type DirectOwnerCall = (request: Request) => boolean;
type Background = { waitUntil(work: Promise<unknown>): void };

// Only retry immutable, already authorized assignments. Nothing in the
// current call supplies a task, destination or credential to the retry.
function resume(env: SiteEnv, background?: Background) {
	const actionsOnly = env.DOT_SITE_MODE === "owner-actions";
	const combined = env.DOT_SITE_MODE === "combined";
	if (!env.HERDR_OUTBOX || !background || (!actionsOnly && !combined)) return;
	const delegate = herdrOwnerTools(env).find(
		(entry) => entry.path === "delegate",
	);
	if (!delegate) return;
	background.waitUntil(
		drain(env.HERDR_OUTBOX, (args) =>
			post(env.DOT_HERDR_GATEWAY_URL, "delegate", args, delegate.gatewayToken),
		).catch(() => console.warn("Herdr outbox unavailable")),
	);
}

async function handle(
	request: Request,
	env: SiteEnv,
	directOwnerCall: DirectOwnerCall,
	background?: Background,
) {
	const path = new URL(request.url).pathname;
	const owner = request.headers.get("oai-authenticated-user-id")?.trim();
	const email = request.headers
		.get("oai-authenticated-user-email")
		?.toLowerCase();
	const authorized =
		!!owner && !!email && email === env.DOT_OWNER_EMAIL?.trim().toLowerCase();
	if (path === "/" && request.method === "GET") {
		if (!authorized) return new Response(null, { status: 403 });
		resume(env, background);
		if (env.DOT_SITE_MODE === "owner-actions")
			return new Response(
				[...ownerActions(env), ...herdrReadTools(env)]
					.map(({ tool }) => tool.name)
					.join("\n"),
			);
		return page(env);
	}
	if (path !== "/mcp" || request.method !== "POST")
		return new Response(null, { status: 404 });
	const body: unknown = await request.json().catch(() => null);
	const rpc = object(body) ? body : null;
	const send = (fields: Fields) =>
		Response.json(
			{ jsonrpc: "2.0", id: rpc?.id ?? null, ...fields },
			{
				headers: { "cache-control": "private, no-store" },
			},
		);
	const fail = (code: number, message: string, data?: Fields) =>
		send({ error: { code, message, data } });
	const done = (result: Fields) =>
		send({ result: { resultType: "complete", ...result } });
	if (rpc?.jsonrpc !== "2.0" || typeof rpc.method !== "string")
		return fail(-32600, "Invalid request");
	const { method } = rpc;
	const p = object(rpc.params) ? rpc.params : {};
	const connectors = enabled(env);
	const actionsOnly = env.DOT_SITE_MODE === "owner-actions";
	const combined = env.DOT_SITE_MODE === "combined";
	if (/^(server|tools|events)\/[a-z]+$/.test(method)) {
		console.info("MCP", method, authorized ? "owner" : "no owner identity");
	}
	if (method === "server/discover")
		return done({
			supportedVersions: ["2026-07-28"],
			capabilities: actionsOnly ? { tools: {} } : { tools: {}, events: {} },
		});
	const manual = actionsOnly || combined ? ownerActions(env) : [];
	const herdrRead = herdrReadTools(env);
	const entries = actionsOnly
		? [...manual, ...herdrRead]
		: [...eventTools(connectors), ...herdrRead, ...manual];
	if (method === "tools/list")
		return done({ tools: entries.map(({ tool }) => tool) });
	if (method === "events/list") return done({ events: events(connectors) });
	if (!authorized) return new Response(null, { status: 403 });
	const args = object(p.arguments) ? p.arguments : undefined;
	if (method === "tools/call") {
		const entry = entries.find(({ tool }) => tool.name === p.name);
		const action = manual.some((item) => item === entry);
		// An authenticated wake can carry the same owner identity as a direct
		// conversation. Neither MCP arguments nor event contents prove intent.
		if (action && combined && directOwnerCall(request) !== true)
			return new Response(null, { status: 403 });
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
		if (relayPath !== "delegate") resume(env, background);
		try {
			if ("gatewayToken" in entry && typeof entry.gatewayToken === "string") {
				const token = entry.gatewayToken;
				const send = (payload: Fields) =>
					post(env.DOT_HERDR_GATEWAY_URL, relayPath, payload, token);
				let response: Response | undefined;
				if (relayPath === "delegate") {
					const requestKey = String(args.request);
					if (env.HERDR_OUTBOX) {
						if (
							Object.values(args).some(
								(v) => typeof v === "string" && v.includes("\0"),
							)
						)
							return result(
								JSON.stringify(
									delegateFailureResponse(requestKey, "invalid_arguments"),
								),
								true,
							);
						const receipt = await enqueue(env.HERDR_OUTBOX, args);
						if (receipt.status !== "queued") {
							const structured = delegateOutboxResponse(receipt);
							return result(
								JSON.stringify(structured.body),
								structured.isError,
							);
						}
						response = await deliver(env.HERDR_OUTBOX, requestKey, send);
						if (!response) {
							const structured = delegateOutboxResponse(receipt);
							return result(
								JSON.stringify(structured.body),
								structured.isError,
							);
						}
						// Only drain older offline assignments when the bridge just answered.
						resume(env, background);
					} else {
						try {
							response = await send(args);
						} catch {
							return result(
								JSON.stringify(
									delegateFailureResponse(
										requestKey,
										"bridge_offline",
										"unconfirmed",
									),
								),
								true,
							);
						}
					}
					const data = await response
						.json()
						.then((body) => (object(body) ? body : null))
						.catch(() => null);
					if (response.ok && data)
						return result(
							JSON.stringify(delegateGatewayResponse(requestKey, data)),
						);
					if (response.status === 401 || response.status === 403)
						return result(
							JSON.stringify(
								delegateFailureResponse(requestKey, "bridge_unauthorized"),
							),
							true,
						);
					if (response.status === 400 && typeof data?.error === "string")
						return result(
							JSON.stringify(delegateFailureResponse(requestKey, data.error)),
							true,
						);
					return result(
						JSON.stringify(
							delegateFailureResponse(
								requestKey,
								"bridge_offline",
								"unconfirmed",
							),
						),
						true,
					);
				}
				if (
					(relayPath === "result" || relayPath === "cancel") &&
					args.id === undefined &&
					args.request === undefined
				) {
					return result("Invalid arguments", true);
				}
				const otherPath = relayPath as
					| "targets"
					| "read"
					| "jobs"
					| "result"
					| "cancel"
					| "spawn"
					| "close";
				try {
					response = await send(args);
				} catch {
					return result(
						JSON.stringify(gatewayUnavailableResponse(otherPath)),
						true,
					);
				}
				const data = await response
					.json()
					.then((body) => (object(body) ? body : null))
					.catch(() => null);
				if (response.status === 400 && typeof data?.error === "string")
					return result(data.error, true);
				return response.ok && data
					? result(JSON.stringify(data))
					: result(JSON.stringify(gatewayUnavailableResponse(otherPath)), true);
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
		} catch (error) {
			if (error instanceof OutboxError) {
				const reason =
					error.code === "full" ? "outbox_full" : "request_conflict";
				return result(
					JSON.stringify(delegateFailureResponse(String(args.request), reason)),
					true,
				);
			}
			return result(failure, true);
		}
	}
	if (
		actionsOnly ||
		(method !== "events/subscribe" && method !== "events/unsubscribe")
	)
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
		console.warn("Invalid subscription fields", {
			name: !!connector,
			args: !!args,
			mode: mode === "webhook",
			https: typeof url === "string" && url.startsWith("https://"),
			secret: !!secret,
		});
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
		console.warn(
			"Subscription relay failed",
			challenge ? "challenge" : "transport",
		);
		return challenge
			? fail(-32015, "CallbackEndpointError", { reason: "challenge_failed" })
			: fail(-32603, connector.label + " relay unavailable");
	}
}
// Only the host can attest to a direct invocation. Sites currently forwards
// identity, not invocation origin. Fail closed rather than trust a client flag.
export function createSite(directOwnerCall: DirectOwnerCall) {
	return {
		fetch: (request: Request, env: SiteEnv, background?: Background) =>
			handle(request, env, directOwnerCall, background),
	};
}

export default createSite(() => false);
