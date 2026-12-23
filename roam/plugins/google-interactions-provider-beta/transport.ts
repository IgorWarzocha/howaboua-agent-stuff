import type { ProviderStreams } from "@earendil-works/pi-ai";
import type { ResolveMedia } from "./shared/media.ts";
import {
	googleAiUltraProviderId,
	interactionsApi,
	interactionsWireModel,
	isGoogleApiInteractionsModel,
} from "./shared/model.ts";
import { createInteractionsApi } from "./shared/stream.ts";

export function googleTransport(
	native: ProviderStreams,
	lifetime: AbortSignal,
	resolveMedia: (sessionId: string | undefined) => ResolveMedia,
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
				return native.stream(model, context, options);
			if (!isGoogleApiInteractionsModel(model)) {
				const toolChoice: unknown = options?.toolChoice;
				return toolChoice === "any"
					? native.stream(model, context, options)
					: native.streamSimple(model, context, options);
			}
		}
		const interactions = createInteractionsApi(lifetime, {
			// Roam has no terminal blockImages preference.
			getBlockImages: () => false,
			resolveMedia: resolveMedia(options?.sessionId),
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
