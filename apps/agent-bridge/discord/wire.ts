import type { IncomingMessage } from "node:http";

export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseUniqueJson(raw: string | Buffer): unknown {
	const source =
		typeof raw === "string"
			? raw
			: new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(raw);
	const parsed: unknown = JSON.parse(source);
	// JSON.parse validates syntax but discards duplicate keys before a reviver sees them.
	// Match whole string literals so braces and colons in values cannot affect scope.
	const scopes: Set<string>[] = [];
	for (const [token, colon] of source.matchAll(
		/[{}]|"(?:[^"\\]|\\.)*"(\s*:)?/g,
	)) {
		if (token === "{") scopes.push(new Set());
		else if (token === "}") scopes.pop();
		else if (colon) {
			const key: string = JSON.parse(token.slice(0, -colon.length));
			const scope = scopes.at(-1);
			if (!scope || scope.has(key)) throw new Error("duplicate JSON fields");
			scope.add(key);
		}
	}
	return parsed;
}

export function isSnowflake(value: unknown): value is string {
	return (
		typeof value === "string" &&
		/^[1-9][0-9]{0,19}$/.test(value) &&
		BigInt(value) < 2n ** 64n
	);
}

export async function readJsonResponse(
	response: IncomingMessage,
	limit: number,
): Promise<unknown> {
	const chunks: Buffer[] = [];
	let bytes = 0;
	for await (const chunk of response) {
		bytes += chunk.length;
		if (bytes > limit) throw new Error("response too large");
		chunks.push(chunk);
	}
	if (!response.complete) throw new Error("incomplete response");
	return parseUniqueJson(Buffer.concat(chunks));
}
