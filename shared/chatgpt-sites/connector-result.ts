import { isRecord } from "./result.ts";

const RETRYABLE_SESSION_ERROR = Symbol("retryableSessionError");

interface Recovery {
	code?: string;
	saved_version_id?: string;
}

export class SitesOperationUnavailable extends Error {
	constructor() {
		super("Sites action unavailable for this account");
	}
}

export function decodeToolResult(result: unknown) {
	let value = decodeContent(result);
	if (typeof value === "string" && value.startsWith("{")) {
		try {
			value = JSON.parse(value);
		} catch {
			throw Object.assign(
				new Error(
					"Sites returned an invalid result; its outcome is uncertain. Inspect state before another side effect",
				),
				{ code: "outcome_uncertain" },
			);
		}
	}
	if (isRecord(value) && value["ok"] === false && isRecord(value["error"])) {
		const info = value["error"];
		if (errorRecovery(info).saved_version_id) throw backendError(200, info);
		throw Object.assign(new Error(String(info["message"])), {
			topic: info["topic"],
			termsUrl: info["termsUrl"],
			details: info["details"],
		});
	}
	return value;
}

function decodeContent(result: unknown): unknown {
	const envelope = isRecord(result) ? result : undefined;
	if (envelope?.["isError"]) throw backendError(200, result);
	if (envelope?.["structuredContent"] !== undefined)
		return envelope["structuredContent"];
	const texts: unknown[] = Array.isArray(envelope?.["content"])
		? envelope["content"]
				.filter((item: unknown) => isRecord(item) && item["type"] === "text")
				.map((item: Record<string, unknown>) => item["text"])
		: [];
	if (texts.length === 1) {
		try {
			return JSON.parse(String(texts[0]));
		} catch {
			return { message: texts[0] };
		}
	}
	return texts.length > 0 ? { messages: texts } : result;
}

export function backendError(status: number, payload: unknown, login?: string) {
	const serialized = safeStringify(payload);
	const terms = serialized.match(
		/sites_publication_terms_required:\s*(https?:\/\/[^\s"}]+)/i,
	);
	const recovery = errorRecovery(payload);
	if (
		serialized.includes(
			"The published Site does not declare an MCP server. Enable MCP and republish it.",
		)
	) {
		return new Error(
			"Published Site exposes no MCP. Publish a version with an MCP server before requesting a connection.",
		);
	}
	if (status === 404 && serialized.includes("Action not found")) {
		return new SitesOperationUnavailable();
	}
	if (
		(status === 401 || status === 403) &&
		login &&
		!recovery.saved_version_id &&
		!recovery.code &&
		!terms
	)
		return accessDenied(status, login);
	const message = terms
		? "Ask the user to accept the Sites publication terms before retrying."
		: recovery.saved_version_id
			? "Version saved but deployment failed. Resolve the cause, then pass saved_version_id as version_id to deployment.deploy."
			: recovery.code === "site_not_owner_only"
				? "Call site.get to check who has access. Do not switch to shared deployment or change access."
				: `Sites request failed${status ? ` (HTTP ${status})` : ""}`;
	return Object.assign(new Error(message), {
		code: terms ? "terms_required" : recovery.code || "backend_error",
		status,
		termsUrl: terms?.[1],
		details: recovery.saved_version_id
			? { saved_version_id: recovery.saved_version_id }
			: undefined,
		topic: recovery.saved_version_id
			? "deployment"
			: recovery.code
				? "access"
				: undefined,
		...(!recovery.code &&
		!terms &&
		!recovery.saved_version_id &&
		isStaleSessionPayload(status, serialized)
			? { [RETRYABLE_SESSION_ERROR]: true }
			: undefined),
	});
}

export function isRetryableSessionError(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		RETRYABLE_SESSION_ERROR in error &&
		error[RETRYABLE_SESSION_ERROR] === true
	);
}

function isStaleSessionPayload(status: number, serialized: string): boolean {
	if (status >= 500) return false;
	if (status === 410) return true;
	const lower = serialized.toLowerCase();
	return (
		/mcp-session-id.{0,32}(?:missing|expired|invalid)|(?:missing|expired|invalid).{0,32}mcp-session-id/.test(
			lower,
		) ||
		lower.includes("session not found") ||
		lower.includes("invalid session") ||
		lower.includes("session expired") ||
		lower.includes("unknown session") ||
		lower.includes("server not initialized") ||
		lower.includes("session not initialized") ||
		/(?:^|")not initialized[.!]?(?:"|$)/.test(lower)
	);
}

// Keep partial-save recovery from JSON error envelopes, never arbitrary server prose.
function errorRecovery(payload: unknown, depth = 0): Recovery {
	if (depth > 8 || payload == null) return {};
	if (typeof payload === "string") {
		try {
			return errorRecovery(JSON.parse(payload), depth + 1);
		} catch {
			return {};
		}
	}
	if (typeof payload !== "object") return {};
	const found: Recovery = {};
	const code: unknown = "code" in payload ? payload.code : undefined;
	const savedVersionId: unknown =
		"saved_version_id" in payload ? payload.saved_version_id : undefined;
	if (code === "site_not_owner_only") found.code = code;
	if (typeof savedVersionId === "string" && savedVersionId) {
		found.saved_version_id = savedVersionId;
	}
	for (const value of Object.values(payload)) {
		const nested = errorRecovery(value, depth + 1);
		if (!found.code && nested.code) found.code = nested.code;
		if (!found.saved_version_id && nested.saved_version_id)
			found.saved_version_id = nested.saved_version_id;
	}
	return found;
}

function safeStringify(value: unknown): string {
	try {
		return typeof value === "string"
			? value
			: (JSON.stringify(value) ?? String(value));
	} catch {
		return String(value);
	}
}

function accessDenied(status: number, login: string) {
	const message =
		status === 401
			? login
			: "Sites access denied (HTTP 403). Check Sites access for that account and any network or browser challenge.";
	return Object.assign(new Error(message), {
		code: "sites_access_denied",
		status,
		[RETRYABLE_SESSION_ERROR]: status === 401,
	});
}
