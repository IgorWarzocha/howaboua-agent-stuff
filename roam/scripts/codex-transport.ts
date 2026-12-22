import {
	registerSessionResourceCleanup,
	type Provider,
} from "@earendil-works/pi-ai";
import { createCodexTransportStream } from "../../pi/extensions/codex-provider/src/providers/openai-codex/transport-recovery.ts";
import { buildRequestBody } from "../../pi/extensions/codex-provider/src/providers/openai-codex/request-body.ts";
import { closeOpenAICodexWebSocketSessions } from "../../pi/extensions/codex-provider/src/providers/openai-codex/websocket.ts";
import type { ResponsesBody } from "../../pi/extensions/codex-provider/src/providers/openai-codex/types.ts";

registerSessionResourceCleanup(closeOpenAICodexWebSocketSessions);

export function codexTransport(
	responsesLite: boolean,
): Pick<Provider, "stream" | "streamSimple"> {
	const stream: Provider["streamSimple"] = (model, context, options) => {
		return createCodexTransportStream(model, context, options, {
			responsesLite,
			async prepareRequestBody(model, context, options, _lite, resolved) {
				const body = buildRequestBody(model, context, options, resolved);
				const next = await options?.onPayload?.(body, model);
				return next === undefined ? body : (next as ResponsesBody);
			},
		});
	};
	return {
		stream: (model, context, options) =>
			stream(model, context, options as Parameters<typeof stream>[2]),
		streamSimple: stream,
	};
}
