import type { ProviderStreams, TranscriptContext } from "@earendil-works/pi-ai";
import type { ResolveMedia } from "./shared/media.ts";
import {
	googleAiUltraProviderId,
	interactionsApi,
	interactionsWireModel,
	isGoogleApiInteractionsModel,
} from "./shared/model.ts";
import { createInteractionsApi } from "./shared/stream.ts";
import type { ResolveRecording } from "./shared/transcript.ts";

const RECORDING_MARKER_RE = /\[audio:[a-f0-9]{32}\]/g;
const UNSUPPORTED_AUDIO_NOTE = "[Recording: this model can’t hear audio]";

function redactUnsupportedRecordings(
	context: TranscriptContext,
): TranscriptContext {
	let changed = false;
	const messages = context.messages.map((message) => {
		if (message.role !== "user") return message;
		if (typeof message.content === "string") {
			const next = message.content.replace(
				RECORDING_MARKER_RE,
				UNSUPPORTED_AUDIO_NOTE,
			);
			if (next === message.content) return message;
			changed = true;
			return { ...message, content: next };
		}
		let contentChanged = false;
		const content = message.content.map((part) => {
			if (part.type !== "text") return part;
			const next = part.text.replace(
				RECORDING_MARKER_RE,
				UNSUPPORTED_AUDIO_NOTE,
			);
			if (next === part.text) return part;
			contentChanged = true;
			return { ...part, text: next };
		});
		if (!contentChanged) return message;
		changed = true;
		return { ...message, content };
	});
	return changed ? { ...context, messages } : context;
}

export function googleTransport(
	native: ProviderStreams,
	lifetime: AbortSignal,
	resolveMedia: (sessionId: string | undefined) => ResolveMedia,
	resolveRecording?: ResolveRecording,
): ProviderStreams {
	// Match the terminal extension: both entry points use simple thinking
	// defaults unless the caller explicitly chose native Google thinking.
	const stream: ProviderStreams["streamSimple"] = (model, context, options) => {
		// Roam's held provider sets provider to the request code's single id.
		// Only the Ultra catalog uses Interactions as its public API. Restore
		// its wire identity before checking compatibility and replay signatures.
		const ultra = model.api === interactionsApi;
		if (!ultra) {
			if (options && "thinking" in options && options.thinking !== undefined)
				return native.stream(
					model,
					redactUnsupportedRecordings(context),
					options,
				);
			if (!isGoogleApiInteractionsModel(model)) {
				const cleanContext = redactUnsupportedRecordings(context);
				const toolChoice: unknown = options?.toolChoice;
				return toolChoice === "any"
					? native.stream(model, cleanContext, options)
					: native.streamSimple(model, cleanContext, options);
			}
		}
		const interactions = createInteractionsApi(lifetime, {
			// Roam has no terminal blockImages preference.
			getBlockImages: () => false,
			resolveMedia: resolveMedia(options?.sessionId),
			...(resolveRecording ? { resolveRecording } : {}),
		});
		return interactions.streamSimple(
			interactionsWireModel(
				ultra ? { ...model, provider: googleAiUltraProviderId } : model,
			),
			context,
			options,
		);
	};
	return { stream, streamSimple: stream };
}
