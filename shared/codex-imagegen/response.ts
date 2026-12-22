import {
	isAccessRejected,
	isCloudflareChallenge,
	type CodexToolHttpResponse,
} from "./codex-http/http.ts";

export interface ImageResponse {
	data: Array<{ b64_json: string }>;
	metadata: {
		imagegen_request_id?: string;
		transparent_background?: boolean;
		background?: string | null;
		quality?: string | null;
		size?: string | null;
	};
}

export function imageRequestFailure(
	error: unknown,
	signal?: AbortSignal,
): never {
	signal?.throwIfAborted();
	const detail = error instanceof Error ? error.message : String(error);
	throw new Error(
		`Image request failed or was interrupted. Remote outcome is unknown; do not replay automatically: ${detail}`,
		{ cause: error },
	);
}

export function imageArtifactFailure(error: unknown): Error {
	const detail = error instanceof Error ? error.message : String(error);
	return new Error(
		`Image service returned success, but decoding or saving artifacts failed. Do not replay this request: ${detail}`,
		{ cause: error },
	);
}

export function parseImageResponse(
	response: CodexToolHttpResponse,
	openai: boolean,
	accessRejected: () => string,
): unknown {
	const { status, text } = response;
	if (status < 200 || status >= 300) {
		if (isCloudflareChallenge(response))
			throw new Error(
				"Image generation failed: HTTP 403 Cloudflare challenge. Try again later.",
			);
		if (isAccessRejected(response)) throw new Error(accessRejected());
		throw new Error(
			"Image generation failed: HTTP " +
				status +
				(openai ? response.redact(apiErrorMessage(text)).slice(0, 600) : ""),
		);
	}
	try {
		return JSON.parse(text);
	} catch {
		throw new Error(
			"Image service returned success but the response could not be decoded. Do not replay this request.",
		);
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

export function requireImageData(
	parsed: unknown,
	{ headers, redact }: CodexToolHttpResponse,
): ImageResponse {
	if (
		!isRecord(parsed) ||
		!Array.isArray(parsed["data"]) ||
		!parsed["data"].length
	) {
		throw new Error("image generation returned no image data");
	}
	const data = parsed["data"].map((item: unknown) => {
		if (
			!item ||
			typeof item !== "object" ||
			!("b64_json" in item) ||
			typeof item.b64_json !== "string" ||
			!item.b64_json.length
		) {
			throw new Error("image generation returned no image data");
		}
		return { b64_json: item.b64_json };
	});
	const metadata: ImageResponse["metadata"] = {};
	const requestId =
		headers.get("x-codex-imagegen-request-id") ?? headers.get("x-request-id");
	if (requestId !== null) metadata.imagegen_request_id = redact(requestId);
	for (const key of ["background", "quality", "size"] as const) {
		if (key in parsed) {
			const value = parsed[key];
			if (typeof value !== "string" && value !== null) {
				throw new Error(`image generation returned invalid ${key}`);
			}
			metadata[key] = value === null ? null : redact(value);
		}
	}
	if (metadata.background === "transparent" || metadata.background === "opaque")
		metadata.transparent_background = metadata.background === "transparent";
	return { data, metadata };
}

function apiErrorMessage(text: string): string {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return "";
	}
	if (
		!parsed ||
		typeof parsed !== "object" ||
		!("error" in parsed) ||
		!parsed.error ||
		typeof parsed.error !== "object"
	)
		return "";
	const error = parsed.error;
	return "message" in error && typeof error.message === "string"
		? ": " + error.message
		: "";
}
