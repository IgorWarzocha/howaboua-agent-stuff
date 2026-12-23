const SENSITIVE_KEYS = new Set([
	"token",
	"access_token",
	"api_key",
	"client_secret",
	"credential",
	"credentials",
	"private_key",
	"refresh",
	"refresh_token",
	"password",
	"secret",
	"authorization",
	"siwc_bypass_bearer_token",
	"source_repository_credential",
]);

function redact(value: unknown): unknown {
	return redactValue(value, new WeakSet());
}

function redactValue(value: unknown, seen: WeakSet<object>): unknown {
	if (typeof value === "string") return redactString(value);
	if (value === null || typeof value !== "object") return value;
	if (seen.has(value)) return "[circular]";
	seen.add(value);
	if (Array.isArray(value))
		return value.map((entry) => redactValue(entry, seen));

	const output: Record<string, unknown> = {};
	const secretEnvironmentEntry =
		"is_secret" in value && value.is_secret === true;
	for (const [key, entry] of Object.entries(value)) {
		if (
			SENSITIVE_KEYS.has(key.toLowerCase()) ||
			(secretEnvironmentEntry && key === "value")
		) {
			output[key] = "[redacted]";
		} else {
			output[key] = redactValue(entry, seen);
		}
	}
	return output;
}

function redactString(value: string) {
	return value
		.replace(/(https?:\/\/)[^/@\s:]+:[^/@\s]+@/gi, "$1[redacted]@")
		.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, "$1 [redacted]")
		.replace(
			/([?&](?:token|access_token|key|signature|sig)=)[^&#\s]+/gi,
			"$1[redacted]",
		);
}

function boundedJson(value: unknown, maxBytes = 32_000) {
	const serialized = JSON.stringify(redact(value), null, 2);
	if (serialized === undefined) throw new Error("Sites returned no result");
	if (Buffer.byteLength(serialized) > maxBytes)
		throw new Error(
			"Sites output was truncated; use narrower filters or pagination",
		);
	return serialized;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Preserve the same redacted error guidance through either host adapter. */
export async function resultText(run: () => Promise<unknown>) {
	try {
		const value = await run();
		return typeof value === "string" ? redactString(value) : boundedJson(value);
	} catch (error) {
		const info = error instanceof Error ? error : new Error(String(error));
		throw new Error(
			[
				redact(info.message),
				"topic" in info &&
				typeof info.topic === "string" &&
				info.topic &&
				!info.message.includes("sites_documentation(")
					? `See sites_documentation({topic:${JSON.stringify(redactString(info.topic))}})`
					: undefined,
				"termsUrl" in info && info.termsUrl
					? `Terms: ${redact(info.termsUrl)}`
					: undefined,
				"details" in info && info.details
					? boundedJson(info.details)
					: undefined,
			]
				.filter(Boolean)
				.join("\n"),
		);
	}
}
