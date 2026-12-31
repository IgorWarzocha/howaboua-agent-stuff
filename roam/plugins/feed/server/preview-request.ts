// Preview requests never reuse a connection or resolve a checked name a second time.
import { lookup } from "node:dns";
import { get as httpGet, type IncomingMessage } from "node:http";
import { get as httpsGet } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

const USER_AGENT =
	"Mozilla/5.0 (compatible; PiRoamFeed/1.0; +https://github.com/IgorWarzocha/howaboua-agent-stuff)";
const MAX_REDIRECTS = 3;

const reserved = new BlockList();
for (const [network, prefix] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.88.99.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 3],
] as const)
	reserved.addSubnet(network, prefix);
reserved.addSubnet("2001::", 23, "ipv6");
reserved.addSubnet("2001:db8::", 32, "ipv6");
reserved.addSubnet("2002::", 16, "ipv6");
reserved.addSubnet("3fff::", 20, "ipv6");

function isPublic(address: string): boolean {
	if (isIP(address) === 4) return !reserved.check(address);
	// Only global unicast; exclude mapped, scoped and transition addresses.
	return (
		isIP(address) === 6 &&
		!address.includes("%") &&
		/^[23][\da-f]{3}:/i.test(address) &&
		!reserved.check(address, "ipv6")
	);
}

// This is the socket's own lookup. Node may try multiple answers; validate the entire set.
const lookupPublic: LookupFunction = (host, options, done) => {
	lookup(host, { all: true }, (error, records) => {
		if (error) return done(error, []);
		const first = records[0];
		if (!first || !records.every(({ address }) => isPublic(address))) {
			return done(new Error("Non-public preview destination"), []);
		}
		if (options.all) done(null, records);
		else done(null, first.address, first.family);
	});
};

function requestPreview(url: URL, accept: string, signal: AbortSignal) {
	if (
		(url.protocol !== "http:" && url.protocol !== "https:") ||
		url.username ||
		url.password
	) {
		throw new Error("Unsupported preview URL");
	}
	// Numeric hosts bypass Node's lookup hook.
	const host = url.hostname.replace(/^\[|\]$/g, "");
	if (
		!host ||
		/(?:^|\.)(localhost|local|internal)\.?$/i.test(host) ||
		(isIP(host) && !isPublic(host))
	) {
		throw new Error("Non-public preview destination");
	}
	const get = url.protocol === "https:" ? httpsGet : httpGet;
	return new Promise<IncomingMessage>((resolve, reject) => {
		get(
			url,
			{
				agent: false,
				lookup: lookupPublic,
				signal,
				headers: {
					"User-Agent": USER_AGENT,
					Accept: accept,
					"Accept-Encoding": "identity",
				},
			},
			resolve,
		).once("error", reject);
	});
}

async function readBoundedBytes(
	response: IncomingMessage,
	maxBytes: number,
	truncate = false,
) {
	const encoding = response.headers["content-encoding"];
	if (encoding && encoding.toLowerCase() !== "identity")
		throw new Error("Unsupported preview encoding");
	if (!truncate && Number(response.headers["content-length"]) > maxBytes)
		throw new Error("Response too large");
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of response) {
		if (!Buffer.isBuffer(chunk)) throw new Error("Expected binary response");
		if (total + chunk.length > maxBytes) {
			if (!truncate) throw new Error("Response too large");
			chunks.push(chunk.subarray(0, maxBytes - total));
			break;
		}
		chunks.push(chunk);
		total += chunk.length;
		if (truncate && total === maxBytes) break;
	}
	return Buffer.concat(chunks);
}

export async function safeFetch(
	rawUrl: string,
	options: {
		readonly accept: string;
		readonly maxBytes: number;
		readonly timeoutMs: number;
		readonly truncate?: boolean;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<{
	readonly url: string;
	readonly contentType: string;
	readonly bytes: Uint8Array;
}> {
	let current = new URL(rawUrl);
	const timeout = AbortSignal.timeout(options.timeoutMs);
	const signal = options.signal
		? AbortSignal.any([options.signal, timeout])
		: timeout;

	for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
		signal.throwIfAborted();
		const response = await requestPreview(current, options.accept, signal);
		try {
			const status = response.statusCode ?? 0;
			if (status >= 300 && status < 400) {
				const location = response.headers.location;
				if (!location || hop === MAX_REDIRECTS)
					throw new Error("Redirect limit reached");
				current = new URL(location, current);
				continue;
			}
			if (status < 200 || status >= 300) throw new Error("HTTP " + status);
			const bytes = await readBoundedBytes(
				response,
				options.maxBytes,
				options.truncate,
			);
			const contentType = (response.headers["content-type"] ?? "")
				.split(";")[0]!
				.trim()
				.toLowerCase();
			return { url: current.toString(), contentType, bytes };
		} finally {
			response.destroy();
		}
	}
	throw new Error("Redirect limit reached");
}
