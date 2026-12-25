import { roomPath } from "./actions.ts";
export interface PluginEnv {
	DOT_OWNER_ID?: string;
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
	DOT_ROAM_URL?: string;
	DOT_ROAM_TOKEN?: string;
	DISCORD_ROOM_URL?: string;
	DISCORD_ROOM_TOKEN?: string;
}

export type Fields = Record<string, unknown>;
export function post(
	base: string | undefined,
	path: string,
	payload: Fields,
	token?: string,
) {
	if (!base) throw Error("Missing relay URL");
	const url = new URL(base);
	if (
		(url.protocol !== "https:" &&
			!(
				url.protocol === "http:" &&
				["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
			)) ||
		url.username ||
		url.password ||
		url.search ||
		url.hash
	)
		throw Error("Expected a trusted HTTPS or loopback relay base URL");
	url.pathname = url.pathname.replace(/\/$/, "") + "/" + path;
	const headers = new Headers({ "content-type": "application/json" });
	if (token) headers.set("authorization", "Bearer " + token);
	return fetch(url, {
		method: "POST",
		redirect: "error",
		signal: AbortSignal.timeout(12000),
		headers,
		body: JSON.stringify(payload),
	});
}

export async function relay(env: PluginEnv, path: string, payload: Fields) {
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

export async function authenticatedPost(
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

export function relayFields(data: unknown) {
	if (!object(data)) throw Error("Invalid relay response");
	return data;
}

export const object = (value: unknown): value is Fields =>
	value !== null && typeof value === "object" && !Array.isArray(value);
