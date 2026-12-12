import { createHmac, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as https, type RequestOptions } from "node:https";
import { request as http, type IncomingMessage } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import ipaddr from "ipaddr.js";
import { equal, now, type Data } from "./protocol.ts";

export function target(url: string, host: string) {
	if (!host || /[^\x21-\x7e]|[#\\]/.test(url) || !url.startsWith("https://"))
		throw new TypeError("Invalid endpoint");
	const authority = url.slice(8).split(/[/?]/, 1)[0];
	if (authority !== host || new URL(url).hostname !== host)
		throw new TypeError("Invalid host");
	const path = url.slice(8 + authority.length);
	return path.startsWith("/") ? path : "/" + path;
}

function publicAddress(address: string) {
	const ip = ipaddr.parse(address);
	return (
		ip.range() === "unicast" &&
		(ip instanceof ipaddr.IPv4 ||
			(ip.match(ipaddr.IPv6.parse("2000::"), 3) &&
				!ip.match(ipaddr.IPv6.parse("2001::"), 23) &&
				!ip.match(ipaddr.IPv6.parse("3fff::"), 20)))
	);
}

async function request(options: RequestOptions, body: string, timeout = 5000) {
	const local = options.protocol === "http:";
	const limit = local ? 262144 : 8192;
	const response = await new Promise<IncomingMessage>((resolve, reject) => {
		const req = (local ? http : https)(
			{
				...options,
				agent: false,
				method: "POST",
				signal: AbortSignal.timeout(timeout),
				headers: {
					"content-type": "application/json",
					"content-length": Buffer.byteLength(body),
					...options.headers,
				},
			},
			resolve,
		);
		req.on("error", reject);
		req.end(body);
	});
	const chunks: Buffer[] = [];
	let remaining = limit;
	// Preserve the status even when a large error page exceeds the body limit.
	for await (const chunk of response) {
		chunks.push(chunk.subarray(0, remaining));
		remaining -= chunk.length;
		if (remaining <= 0) break;
	}
	return {
		status: response.statusCode ?? 502,
		raw: Buffer.concat(chunks).toString(),
	};
}

export function localPost(
	port: number,
	path: string,
	key: string,
	data: Data,
	timeout: number,
) {
	return request(
		{
			protocol: "http:",
			hostname: "127.0.0.1",
			port,
			path,
			headers: { authorization: "Bearer " + key },
		},
		JSON.stringify(data),
		timeout,
	);
}

export async function reply(url: string, host: string, text: string) {
	const { status } = await request(
		{ hostname: host, path: target(url, host) },
		JSON.stringify({ text }),
	);
	return status >= 200 && status < 300;
}

async function signed(
	host: string,
	url: string,
	sid: string,
	keys: Uint8Array[],
	payload: Data,
) {
	const path = target(url, host);
	const addresses = await lookup(host, { all: true });
	if (
		!addresses.length ||
		addresses.some(({ address }) => !publicAddress(address))
	)
		throw new Error("Non-public address");
	const body = JSON.stringify(payload);
	const id =
		typeof payload.eventId === "string"
			? payload.eventId
			: randomBytes(16).toString("hex");
	const stamp = String(now());
	const signatures = keys.map(
		(key) =>
			"v1," +
			createHmac("sha256", key)
				.update(id + "." + stamp + "." + body)
				.digest("base64"),
	);
	// Pin the actual socket, not just the DNS check. Keep the original TLS identity.
	return request(
		{
			hostname: addresses[0].address,
			servername: host,
			path,
			headers: {
				host,
				"webhook-id": id,
				"webhook-timestamp": stamp,
				"webhook-signature": signatures.join(" "),
				"X-MCP-Subscription-Id": sid,
			},
		},
		body,
	);
}

export type Subscription = {
	id: string;
	url: string;
	key: Uint8Array;
	expires: number;
	verified: number;
	old_key: Uint8Array | null;
	rotate_until: number;
};

export async function verify(
	host: string,
	url: string,
	sid: string,
	key: Buffer,
) {
	const challenge = randomBytes(32).toString("hex");
	try {
		const { status, raw } = await signed(host, url, sid, [key], {
			type: "verification",
			challenge,
		});
		return (
			status >= 200 &&
			status < 300 &&
			equal(JSON.parse(raw).challenge, challenge)
		);
	} catch {
		return false;
	}
}

export async function deliver(host: string, row: Subscription, event: Data) {
	let status = 502;
	for (const delay of [0, 1000, 2000]) {
		if (delay) await wait(delay);
		const time = now();
		if (time >= row.expires) return 410;
		const keys = [row.key];
		if (time < row.rotate_until && row.old_key) keys.push(row.old_key);
		try {
			status = (await signed(host, row.url, row.id, keys, event)).status;
		} catch {
			status = 502;
		}
		if (status < 500 && status !== 408 && status !== 429) break;
	}
	return status;
}
