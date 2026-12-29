import type { AudiogenAuth, ProvidedFilePayload } from "./types.ts";

const AUDIOGEN_MCP_ENDPOINT = "https://chatgpt.com/backend-api/ps/mcp";
const OPENAI_FILES_BASE = "https://chatgpt.com/backend-api";
const TOOL_TIMEOUT_MS = 180_000;
const FILE_REQUEST_TIMEOUT_MS = 60_000;
const FINALIZE_TIMEOUT_MS = 30_000;
const FINALIZE_RETRY_MS = 250;
const MAX_DOWNLOAD_BYTES = 128 * 1024 * 1024;
const MAX_TEXT_BODY_BYTES = 24 * 1024 * 1024;

export interface McpContentItem {
	type: string;
	text?: string | undefined;
	data?: string | undefined;
	mimeType?: string | undefined;
	name?: string | undefined;
	uri?: string | undefined;
	size?: number | undefined;
	_meta?: Record<string, unknown> | undefined;
}

export interface McpToolResult {
	content: McpContentItem[];
	isError?: boolean | undefined;
	structuredContent?: Record<string, unknown> | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function baseAuthHeaders(auth: AudiogenAuth): Record<string, string> {
	return {
		authorization: `Bearer ${auth.token}`,
		"chatgpt-account-id": auth.accountId,
		"user-agent": "codex-cli/0.180.0",
	};
}

function combineSignal(
	signal: AbortSignal | undefined,
	timeoutMs: number,
): AbortSignal {
	const timeout = AbortSignal.timeout(timeoutMs);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function readBoundedText(
	response: Response,
	maxBytes: number,
): Promise<string> {
	const body = response.body;
	if (!body) return "";
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			total += value.byteLength;
			if (total > maxBytes) {
				await reader.cancel();
				throw new Error("Sound backend response exceeded size limit.");
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	const joined = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		joined.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder().decode(joined);
}

async function readBoundedBytes(
	response: Response,
	maxBytes: number,
): Promise<Uint8Array> {
	const body = response.body;
	if (!body) return new Uint8Array();
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			total += value.byteLength;
			if (total > maxBytes) {
				await reader.cancel();
				throw new Error("Downloaded audio asset exceeded 128 MB limit.");
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out;
}

function parseRpcMessages(
	text: string,
	contentType: string | null,
): Record<string, unknown>[] {
	const trimmed = text.trim();
	if (!trimmed) return [];
	if (contentType?.toLowerCase().includes("text/event-stream")) {
		const messages: Record<string, unknown>[] = [];
		for (const line of trimmed.split(/\r?\n/)) {
			if (!line.startsWith("data:")) continue;
			const payload = line.slice(5).trim();
			if (!payload || payload === "[DONE]") continue;
			const parsed: unknown = JSON.parse(payload);
			if (isRecord(parsed)) messages.push(parsed);
		}
		return messages;
	}
	const parsed: unknown = JSON.parse(trimmed);
	return isRecord(parsed) ? [parsed] : [];
}

function formatBackendStatusError(
	status: number,
	body: string,
	loginMessage: string,
): Error {
	if (status === 401 || status === 403) return new Error(loginMessage);
	const snippet = body.trim().slice(0, 300);
	return new Error(
		`Codex Sound request failed (HTTP ${status})${snippet ? `: ${snippet}` : ""}`,
	);
}

export async function callSoundTool(
	toolName: string,
	args: Record<string, unknown>,
	options: {
		auth: AudiogenAuth;
		loginMessage: string;
		fetch?: typeof fetch | undefined;
		signal?: AbortSignal | undefined;
	},
): Promise<McpToolResult> {
	const fetchImpl = options.fetch ?? fetch;
	const signal = combineSignal(options.signal, TOOL_TIMEOUT_MS);
	signal.throwIfAborted();
	const requestId = Math.floor(Math.random() * 1_000_000) + 1;
	const response = await fetchImpl(AUDIOGEN_MCP_ENDPOINT, {
		method: "POST",
		headers: {
			...baseAuthHeaders(options.auth),
			"x-openai-product-sku": "codex",
			originator: "codex_cli_rs",
			accept: "application/json, text/event-stream",
			"content-type": "application/json",
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: requestId,
			method: "tools/call",
			params: { name: toolName, arguments: args },
		}),
		signal,
		redirect: "error",
	});
	const text = await readBoundedText(response, MAX_TEXT_BODY_BYTES);
	if (!response.ok) {
		throw formatBackendStatusError(response.status, text, options.loginMessage);
	}
	const messages = parseRpcMessages(text, response.headers.get("content-type"));
	const reply =
		messages.find((msg) => msg["id"] === requestId) ?? messages.at(-1);
	if (!reply) {
		throw new Error(`Codex Sound (${toolName}) returned an empty MCP reply.`);
	}
	if (isRecord(reply["error"])) {
		const message =
			typeof reply["error"]["message"] === "string"
				? reply["error"]["message"]
				: JSON.stringify(reply["error"]);
		throw new Error(`Codex Sound (${toolName}) error: ${message}`);
	}
	const result = reply["result"];
	if (!isRecord(result) || !Array.isArray(result["content"])) {
		throw new Error(`Codex Sound (${toolName}) returned an invalid result.`);
	}
	const content: McpContentItem[] = result["content"].filter(
		(item): item is McpContentItem =>
			isRecord(item) && typeof item["type"] === "string",
	);
	const structuredContent = isRecord(result["structuredContent"])
		? result["structuredContent"]
		: undefined;
	return {
		content,
		isError: result["isError"] === true,
		...(structuredContent ? { structuredContent } : {}),
	};
}

export async function uploadSoundStateFile(
	fileName: string,
	bytes: Uint8Array,
	options: {
		auth: AudiogenAuth;
		loginMessage: string;
		fetch?: typeof fetch | undefined;
		signal?: AbortSignal | undefined;
	},
): Promise<ProvidedFilePayload> {
	const fetchImpl = options.fetch ?? fetch;
	const createSignal = combineSignal(options.signal, FILE_REQUEST_TIMEOUT_MS);
	const createRes = await fetchImpl(`${OPENAI_FILES_BASE}/files`, {
		method: "POST",
		headers: {
			...baseAuthHeaders(options.auth),
			"content-type": "application/json",
		},
		body: JSON.stringify({
			file_name: fileName,
			file_size: bytes.byteLength,
			use_case: "codex",
			codex_connector_id: "connector_openai_audiogen",
			codex_action_name: "extend_audio",
		}),
		signal: createSignal,
		redirect: "error",
	});
	const createText = await readBoundedText(createRes, 1024 * 1024);
	if (!createRes.ok) {
		throw formatBackendStatusError(
			createRes.status,
			createText,
			options.loginMessage,
		);
	}
	const created: unknown = JSON.parse(createText);
	if (
		!isRecord(created) ||
		typeof created["file_id"] !== "string" ||
		typeof created["upload_url"] !== "string"
	) {
		throw new Error("OpenAI file upload reservation returned invalid payload.");
	}
	const fileId = created["file_id"];
	const uploadUrl = created["upload_url"];
	const putHeaders = new Headers({
		"x-ms-blob-type": "BlockBlob",
		"x-ms-client-request-id": crypto.randomUUID(),
		"content-length": String(bytes.byteLength),
	});
	if (isRecord(created["upload_headers"])) {
		for (const [key, value] of Object.entries(created["upload_headers"])) {
			if (typeof value === "string") putHeaders.set(key, value);
		}
	}
	const putSignal = combineSignal(options.signal, FILE_REQUEST_TIMEOUT_MS);
	const putBody = new Uint8Array(bytes.byteLength);
	putBody.set(bytes);
	const putRes = await fetchImpl(uploadUrl, {
		method: "PUT",
		headers: putHeaders,
		body: putBody,
		signal: putSignal,
	});
	if (!putRes.ok) {
		const errBody = await readBoundedText(putRes, 64 * 1024).catch(() => "");
		throw new Error(
			`Failed uploading continuation file (${putRes.status})${errBody ? `: ${errBody.slice(0, 200)}` : ""}`,
		);
	}

	const deadline = Date.now() + FINALIZE_TIMEOUT_MS;
	while (true) {
		const finSignal = combineSignal(options.signal, FILE_REQUEST_TIMEOUT_MS);
		const finRes = await fetchImpl(
			`${OPENAI_FILES_BASE}/files/${encodeURIComponent(fileId)}/uploaded`,
			{
				method: "POST",
				headers: {
					...baseAuthHeaders(options.auth),
					"content-type": "application/json",
				},
				body: "{}",
				signal: finSignal,
				redirect: "error",
			},
		);
		const finText = await readBoundedText(finRes, 1024 * 1024);
		if (!finRes.ok) {
			throw formatBackendStatusError(
				finRes.status,
				finText,
				options.loginMessage,
			);
		}
		const fin: unknown = JSON.parse(finText);
		if (!isRecord(fin) || typeof fin["status"] !== "string") {
			throw new Error("OpenAI file finalize returned invalid payload.");
		}
		if (fin["status"] === "success") {
			if (typeof fin["download_url"] !== "string" || !fin["download_url"]) {
				throw new Error("OpenAI file finalize omitted download_url.");
			}
			return {
				file_id: fileId,
				download_url: fin["download_url"],
				file_name:
					typeof fin["file_name"] === "string" ? fin["file_name"] : fileName,
				mime_type:
					typeof fin["mime_type"] === "string"
						? fin["mime_type"]
						: "application/octet-stream",
			};
		}
		if (fin["status"] === "retry" && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, FINALIZE_RETRY_MS));
			continue;
		}
		const reason =
			typeof fin["error_message"] === "string"
				? fin["error_message"]
				: `status=${fin["status"]}`;
		throw new Error(`OpenAI file finalize failed: ${reason}`);
	}
}

export async function downloadSignedFile(
	url: string,
	options: {
		fetch?: typeof fetch | undefined;
		signal?: AbortSignal | undefined;
	},
): Promise<Uint8Array> {
	const parsed = URL.parse(url);
	if (!parsed || parsed.protocol !== "https:") {
		throw new Error("Refusing to download audio asset from non-HTTPS URL.");
	}
	const fetchImpl = options.fetch ?? fetch;
	const signal = combineSignal(options.signal, FILE_REQUEST_TIMEOUT_MS);
	const response = await fetchImpl(url, { method: "GET", signal });
	if (!response.ok) {
		throw new Error(
			`Failed downloading audio asset (HTTP ${response.status}).`,
		);
	}
	return readBoundedBytes(response, MAX_DOWNLOAD_BYTES);
}
