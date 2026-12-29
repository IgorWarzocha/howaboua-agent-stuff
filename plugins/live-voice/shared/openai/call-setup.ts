import {
	fetch as undiciFetch,
	FormData,
	ProxyAgent,
	type Response,
} from "undici";
import type { OpenAIVoiceModel, OpenAIVoiceSection } from "../settings.ts";
import { TRANSCRIPTION_MODEL } from "./transcriber.ts";
import {
	PUBLIC_REALTIME_INSTRUCTIONS,
	SEND_TASK_TOOL,
} from "./public-turns.ts";
import { END_CALL_TOOL } from "./end-call.ts";
import { resolveWebSocketProxyForTarget } from "./websocket-connection.ts";
import { MAX_REALTIME_SDP_BYTES } from "./wire.ts";

// The saved Live selections are shared with Herdr Voice, not wire IDs.
const CODEX_LIVE_MODEL = "gpt-live-1.2-codex";
const API_LIVE_MODEL = "gpt-live-1.2";

type RealtimeCallResult = { status: number; answer: string };
export type RealtimeCallSetup = (
	endpoint: string,
	headers: Headers,
	signal: AbortSignal,
	body: string | FormData,
	env?: Record<string, string>,
) => Promise<RealtimeCallResult>;

function buildCodexLiveCallRequest(
	sdp: string,
	config: CallConfig,
	instructions: string,
	initialItems?: RealtimeInitialMessageItem[],
) {
	return {
		sdp,
		session: {
			model: CODEX_LIVE_MODEL,
			instructions,
			audio: { output: { voice: config.voice.v3Voice } },
			delegation: {
				type: "client",
				ack_filler: config.voice.delegationAcknowledgements,
			},
			...(initialItems?.length ? { initial_items: initialItems } : {}),
		},
	};
}

function buildApiLiveCallRequest(
	sdp: string,
	config: CallConfig,
	instructions: string,
	initialItems?: RealtimeInitialMessageItem[],
) {
	return {
		session: {
			model: API_LIVE_MODEL,
			instructions,
			speech_eagerness: config.voice.speechEagerness,
			audio: { output: { voice: config.voice.liveVoice } },
			delegation: { type: "client" },
			...(initialItems?.length ? { input: initialItems } : {}),
		},
		transport: { type: "webrtc", sdp },
	};
}

export function parseApiLiveAnswer(answer: string): string {
	let result: unknown;
	try {
		result = JSON.parse(answer);
	} catch {
		throw new Error(
			"Voice returned an invalid session response. Start voice again.",
		);
	}
	if (
		!result ||
		typeof result !== "object" ||
		!("transport" in result) ||
		!result.transport ||
		typeof result.transport !== "object" ||
		!("sdp" in result.transport) ||
		typeof result.transport.sdp !== "string" ||
		!result.transport.sdp.trim() ||
		Buffer.byteLength(result.transport.sdp) > MAX_REALTIME_SDP_BYTES
	)
		throw new Error(
			"Voice returned an invalid session response. Start voice again.",
		);
	return result.transport.sdp;
}

export const setupRealtimeCall: RealtimeCallSetup = async (
	endpoint,
	headers,
	signal,
	body,
	env,
) => {
	const proxy = await resolveWebSocketProxyForTarget(endpoint, env);
	const dispatcher = proxy ? new ProxyAgent(proxy) : undefined;
	try {
		const response = await undiciFetch(endpoint, {
			method: "POST",
			headers: Object.fromEntries(headers),
			signal,
			body,
			...(dispatcher ? { dispatcher } : {}),
		});
		return {
			status: response.status,
			answer: await readBoundedResponseText(response, MAX_REALTIME_SDP_BYTES),
		};
	} finally {
		await dispatcher?.close();
	}
};

async function readBoundedResponseText(
	response: Response,
	maxBytes: number,
): Promise<string> {
	const declaredBytes = Number(response.headers.get("content-length"));
	if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes)
		throw new Error(`Codex voice response exceeded ${maxBytes} bytes`);
	if (!response.body) return "";
	const reader = response.body.getReader();
	const chunks: Buffer[] = [];
	let bytes = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			const chunk = Buffer.from(value);
			bytes += chunk.byteLength;
			if (bytes > maxBytes) {
				await reader.cancel().catch(() => {});
				throw new Error(`Codex voice response exceeded ${maxBytes} bytes`);
			}
			chunks.push(chunk);
		}
	} finally {
		reader.releaseLock();
	}
	return Buffer.concat(chunks, bytes).toString("utf8");
}

export interface RealtimeInitialMessageItem {
	type: "message";
	role: "developer" | "user" | "assistant";
	content: Array<{
		type: "input_text" | "output_text";
		text: string;
	}>;
}
const VOICE_STARTUP_CONTEXT_HEADER =
	"Earlier conversation, possibly summarized. Use as background; do not repeat unless relevant.";
export function renderVoiceStartupContext(summary: string): string {
	return `${VOICE_STARTUP_CONTEXT_HEADER}\n<startup_context>\n${summary}\n</startup_context>`;
}
export function realtimeRequestModel(model: OpenAIVoiceModel): string {
	return model === "realtime-2.1-mini"
		? "gpt-realtime-2.1-mini"
		: "gpt-realtime-2.1";
}

type CallConfig = {
	voice: Pick<
		OpenAIVoiceSection,
		| "model"
		| "liveVoice"
		| "speechEagerness"
		| "v3Voice"
		| "realtimeVoice"
		| "delegationAcknowledgements"
	>;
};

export function buildCallRequest(
	auth: { baseUrl: string; headers: Headers },
	sdp: string,
	config: CallConfig,
	instructions: string,
	initialItems?: RealtimeInitialMessageItem[],
	tools: readonly object[] = [],
): {
	endpoint: string;
	headers: Headers;
	requestBody: string | FormData;
	apiLive: boolean;
	publicRealtime: boolean;
} {
	const headers = new Headers(auth.headers);
	const apiLive = config.voice.model === "api-live-1.1";
	const publicRealtime = config.voice.model !== "codex-live-1.1" && !apiLive;
	if (!publicRealtime) {
		headers.delete("openai-alpha");
		if (!apiLive) headers.set("openai-alpha", "quicksilver=v2");
		headers.set("content-type", "application/json");
	} else {
		headers.delete("content-type");
		headers.delete("openai-alpha");
	}
	const baseUrl = auth.baseUrl.replace(/\/+$/, "");
	const endpoint = apiLive
		? `${baseUrl}/live/sessions`
		: `${baseUrl}/realtime/calls${publicRealtime ? "" : "?intent=quicksilver&architecture=avas"}`;
	let requestBody: string | FormData;
	if (publicRealtime) {
		const form = new FormData();
		form.set("sdp", sdp);
		form.set(
			"session",
			JSON.stringify({
				type: "realtime",
				model: realtimeRequestModel(config.voice.model),
				instructions,
				audio: {
					input: {
						transcription: { model: TRANSCRIPTION_MODEL },
						turn_detection: {
							type: "server_vad",
							create_response: true,
							interrupt_response: true,
						},
					},
					output: { voice: config.voice.realtimeVoice },
				},
				tools: [SEND_TASK_TOOL, END_CALL_TOOL, ...tools],
				tool_choice: "auto",
			}),
		);
		requestBody = form;
	} else if (apiLive)
		requestBody = JSON.stringify(
			buildApiLiveCallRequest(sdp, config, instructions, initialItems),
		);
	else
		requestBody = JSON.stringify(
			buildCodexLiveCallRequest(sdp, config, instructions, initialItems),
		);

	return { endpoint, headers, requestBody, apiLive, publicRealtime };
}

export function sendRealtimeContext(
	sendData: (message: unknown) => void,
	initialItems?: RealtimeInitialMessageItem[],
) {
	for (const item of initialItems ?? [])
		sendData({
			type: "conversation.item.create",
			item: {
				type: "message",
				role: item.role === "developer" ? "system" : item.role,
				content: item.content.map((part) => ({
					type: item.role === "assistant" ? "text" : "input_text",
					text: part.text,
				})),
			},
		});
	sendData({
		type: "conversation.item.create",
		item: {
			type: "message",
			role: "system",
			content: [{ type: "input_text", text: PUBLIC_REALTIME_INSTRUCTIONS }],
		},
	});
}
