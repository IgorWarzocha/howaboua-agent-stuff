import {
	namespaceResponsesLiteInputTools,
	responsesLitePrefix,
} from "./responses-lite-tools.ts";
type ImageCopy = (
	source: Record<string, unknown>,
	copy: Record<string, unknown>,
) => void;
export interface ResponsesLiteCompatibleBody {
	model: string;
	input: unknown[];
	instructions?: string | undefined;
	tools?: unknown[] | undefined;
	parallel_tool_calls?: boolean | undefined;
	reasoning?: unknown | undefined;
	client_metadata?: Record<string, string> | undefined;
	[key: string]: unknown;
}

export function isResponsesLiteCompatibleBody(
	value: unknown,
): value is ResponsesLiteCompatibleBody {
	return (
		isRecord(value) &&
		typeof value["model"] === "string" &&
		Array.isArray(value["input"])
	);
}

export function isResponsesLiteRequest(
	body: ResponsesLiteCompatibleBody,
): boolean {
	return (
		body.instructions === undefined &&
		body.tools === undefined &&
		isRecord(body.input[0]) &&
		body.input[0]["type"] === "additional_tools"
	);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function prepareLiteContent(
	content: unknown,
	onImageCopy?: ImageCopy,
): unknown {
	if (!Array.isArray(content)) return content;
	return content.map((item) => {
		if (!isRecord(item) || item["type"] !== "input_image") return item;
		const imageUrl = item["image_url"];
		if (typeof imageUrl === "string" && /^https?:\/\//i.test(imageUrl)) {
			return {
				type: "input_text",
				text: "image content omitted because remote image URLs are not supported",
			};
		}
		const { detail: _detail, ...image } = item;
		onImageCopy?.(item, image);
		return image;
	});
}

export function prepareLiteInput(
	input: readonly unknown[],
	onImageCopy?: ImageCopy,
): unknown[] {
	const prepared = input.map((item) => {
		if (!isRecord(item)) return item;
		if (
			item["type"] === "message" ||
			item["role"] === "user" ||
			item["role"] === "developer" ||
			item["role"] === "system"
		) {
			return {
				...item,
				content: prepareLiteContent(item["content"], onImageCopy),
			};
		}
		if (
			(item["type"] === "function_call_output" ||
				item["type"] === "custom_tool_call_output") &&
			isRecord(item["output"])
		) {
			return {
				...item,
				output: {
					...item["output"],
					content: prepareLiteContent(item["output"]["content"], onImageCopy),
				},
			};
		}
		if (
			(item["type"] === "function_call_output" ||
				item["type"] === "custom_tool_call_output") &&
			Array.isArray(item["output"])
		) {
			return {
				...item,
				output: prepareLiteContent(item["output"], onImageCopy),
			};
		}
		return item;
	});
	return namespaceResponsesLiteInputTools(prepared);
}

export function applyResponsesLiteRequest<
	TBody extends ResponsesLiteCompatibleBody,
>(body: TBody, onImageCopy?: ImageCopy): TBody {
	const reasoning = {
		...(isRecord(body.reasoning) ? body.reasoning : {}),
		context: "all_turns",
	};
	if (isResponsesLiteRequest(body))
		return {
			...body,
			input: namespaceResponsesLiteInputTools(body.input),
			parallel_tool_calls: false,
			reasoning,
		};
	const instructions =
		typeof body.instructions === "string" ? body.instructions : undefined;
	const tools = Array.isArray(body.tools) ? body.tools : [];
	const prefix = responsesLitePrefix(tools, instructions);
	const { instructions: _instructions, tools: _tools, ...rest } = body;
	return {
		...rest,
		input: [...prefix, ...prepareLiteInput(body.input, onImageCopy)],
		parallel_tool_calls: false,
		reasoning,
	} as TBody;
}

export function applyResponsesLiteWebSocketMetadata<
	TBody extends ResponsesLiteCompatibleBody,
>(body: TBody): TBody & { client_metadata: Record<string, string> } {
	return {
		...body,
		client_metadata: {
			...(body.client_metadata ?? {}),
			ws_request_header_x_openai_internal_codex_responses_lite: "true",
		},
	};
}
