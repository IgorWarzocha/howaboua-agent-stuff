import { prepareResponsesLiteInputImages } from "./responses-lite-images.ts";
import { resizeImage } from "@earendil-works/pi-coding-agent";
import {
	type ResponsesLiteCompatibleBody,
	prepareLiteInput,
	applyResponsesLiteRequest as applyLite,
} from "../../shared/responses-lite.ts";
export {
	type ResponsesLiteCompatibleBody,
	isResponsesLiteCompatibleBody,
	applyResponsesLiteWebSocketMetadata,
} from "../../shared/responses-lite.ts";
import { propagateProjectedImageSource } from "../openai-responses/input-content.ts";

export { RESPONSES_LITE_HEADER } from "./constants.ts";

export async function prepareResponsesLiteConversationInput(
	input: readonly unknown[],
	sessionId?: string,
): Promise<unknown[]> {
	return prepareResponsesLiteInputImages(
		prepareLiteInput(input, propagateProjectedImageSource),
		sessionId,
		resizeImage,
	);
}

export async function prepareResponsesLiteRequestImages<
	TBody extends ResponsesLiteCompatibleBody,
>(body: TBody, sessionId?: string): Promise<TBody> {
	return {
		...body,
		input: await prepareResponsesLiteInputImages(
			body.input,
			sessionId,
			resizeImage,
		),
	};
}

export function applyResponsesLiteRequest<
	TBody extends ResponsesLiteCompatibleBody,
>(body: TBody): TBody {
	return applyLite(body, propagateProjectedImageSource);
}
