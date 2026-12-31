import type { Api, Model } from "@earendil-works/pi-ai";
import { resolveCodexRequestedReasoningEffort } from "../../shared/codex-provider/transport/openai-codex/request-body.ts";
import type {
	OpenAICodexStreamOptions,
	ResponsesBody,
} from "../../shared/codex-provider/transport/openai-codex/types.ts";
import { withRemoteCompactionV2Feature } from "../../shared/codex-provider/transport/openai-responses/compaction-v2-feature.ts";
import {
	TURN_METADATA_HEADER,
	PARENT_HEADER,
	SUBAGENT_HEADER,
} from "../../shared/codex-provider/codex-request.ts";

export type RunIdentity = {
	turnId: string;
	windowNumber: number;
	contextWindowId: string;
};
const WINDOW = "x-codex-window-id";
const MAX_TURN_BYTES = 8096;

// This is an HTTP header as well as a JSON string in client_metadata.
function header(value: Record<string, unknown>) {
	const json = JSON.stringify(value).replace(
		/[^\x20-\x7e]/g,
		(c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
	);
	if (json.length <= MAX_TURN_BYTES) return json;
	throw new Error("Codex turn metadata exceeds the 8096-byte limit");
}

export function websocketMetadata(body: ResponsesBody, prewarm: boolean) {
	const metadata = {
		...body.client_metadata,
		"x-codex-ws-stream-request-start-ms": String(Date.now()),
	};
	const turn = body.client_metadata?.[TURN_METADATA_HEADER];
	if (prewarm && turn)
		return {
			...metadata,
			[TURN_METADATA_HEADER]: header({
				...JSON.parse(turn),
				request_kind: "prewarm",
			}),
		};
	return metadata;
}

/** Snapshot before preconnect; the same values travel in HTTP and every WS frame. */
export function subscriptionOptions(
	model: Model<Api>,
	options: OpenAICodexStreamOptions | undefined,
	identity?: RunIdentity,
): OpenAICodexStreamOptions {
	const headers = withRemoteCompactionV2Feature(options?.headers);
	headers["openai-beta"] = null;
	headers["x-responsesapi-include-timing-metrics"] = null;
	const thread =
		options?.cacheRetention === "none" ? undefined : options?.sessionId;
	const parent = headers[PARENT_HEADER];
	const session = thread && (headers["session-id"] ?? thread);
	if (parent) headers[SUBAGENT_HEADER] = "collab_spawn";
	const run =
		thread && !options?.disableContinuation && !options?.canonicalCompaction
			? identity
			: undefined;
	const windowId = run ? thread + ":" + run.windowNumber : undefined;
	const kind = options?.canonicalCompaction
		? "compaction"
		: run
			? "turn"
			: undefined;
	const turn = header({
		session_id: session,
		thread_id: thread,
		turn_id: run?.turnId,
		window_id: windowId,
		window_number: run?.windowNumber,
		context_window_id: run?.contextWindowId,
		request_kind: kind,
		...(parent
			? { parent_thread_id: parent, subagent_kind: "thread_spawn" }
			: {}),
		model: model.id,
		reasoning_effort: resolveCodexRequestedReasoningEffort(model, options),
	});
	headers[TURN_METADATA_HEADER] = turn;
	if (windowId) headers[WINDOW] = windowId;
	const onPayload = options?.onPayload;
	return {
		...options,
		headers,
		websocketMetadata,
		async onPayload(payload, currentModel) {
			const body = ((await onPayload?.(payload, currentModel)) ??
				payload) as ResponsesBody;
			const metadata: Record<string, string> = {
				...body.client_metadata,
				originator: "codex_cli_rs",
				...(session && thread
					? { session_id: session, thread_id: thread }
					: {}),
				...(run && windowId ? { turn_id: run.turnId, [WINDOW]: windowId } : {}),
				...(parent
					? { [PARENT_HEADER]: parent, [SUBAGENT_HEADER]: "collab_spawn" }
					: {}),
				[TURN_METADATA_HEADER]: turn,
			};
			return { ...body, client_metadata: metadata };
		},
	};
}
