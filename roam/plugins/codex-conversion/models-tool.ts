import {
	MODELS_DESCRIPTION,
	MODEL_ID,
	CLASSIFIER_IMAGES,
	IMAGE_ASPECT_RATIO,
	IMAGE_SIZE,
} from "./shared/tool-copy.ts";
import {
	agentTool,
	arr,
	bool,
	described,
	lit,
	map,
	nul,
	num,
	obj,
	opt,
	recursive,
	str,
	union,
	unknown,
	type Context,
	type JsonValue,
} from "@earendil-works/pi-roam/v1";
import type {
	Models,
	ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { PccSettingsKind } from "./contract.ts";

const jsonValue = recursive<JsonValue>("model-state", (self) =>
	union([nul(), bool(), num(), str(), arr(self), map(self)]),
);
const imageBlock = obj({ type: lit("image"), mimeType: str(), data: str() });
const textBlock = obj({ type: lit("text"), text: str() });
const question = union([
	obj({
		type: lit("choice"),
		instructions: str(),
		criteria: { ...map(str()), minProperties: 1 },
	}),
	obj({
		type: lit("score"),
		instructions: str(),
		criteria: arr(str(), { min: 1 }),
	}),
	obj({
		type: lit("bool"),
		instructions: str(),
		criteria: obj({ true: str(), false: str() }),
	}),
]);
const modelId = described(
	str({
		pattern: "^[^/\\s]+/\\S+$",
	}),
	MODEL_ID,
);
const classify = obj({
	action: lit("classify"),
	model: modelId,
	state: map(jsonValue),
	questions: { ...map(question), minProperties: 1 },
	images: opt(described(arr(imageBlock), CLASSIFIER_IMAGES)),
});
const generateImages = obj({
	action: lit("generate_images"),
	model: modelId,
	input: arr(union([textBlock, imageBlock]), { min: 1 }),
	aspectRatio: opt(described(str({ pattern: "\\S" }), IMAGE_ASPECT_RATIO)),
	size: opt(described(str({ pattern: "\\S" }), IMAGE_SIZE)),
});
const parameters = union([obj({}), classify, generateImages]);

export function modelsTool(
	authorize: (api: ToolExecutionApi, context: Context) => Promise<unknown>,
) {
	return defineTool({
		name: agentTool(PccSettingsKind.name, "models"),
		description: MODELS_DESCRIPTION,
		parameters,
		structuredOutputSchema: unknown(),
		replay: "unsafe",
		async execute(args, api, context) {
			const signal = context.abortSignal;
			signal?.throwIfAborted();
			await authorize(api, context);
			const registry = api.models;
			if (!("action" in args)) {
				const details = await discover(registry, signal);
				return {
					output: [{ type: "text" as const, text: JSON.stringify(details) }],
					structuredOutput: details,
				};
			}
			const options = {
				...(signal ? { signal } : {}),
				sessionId: String(api.conversationId),
			};
			const result =
				args.action === "classify"
					? await registry.classify(
							resolveModel(registry, "classifier", args.model),
							{
								state: args.state,
								questions: args.questions,
								...(args.images ? { images: args.images } : {}),
							},
							options,
						)
					: await registry.generateImages(
							resolveModel(registry, "image", args.model),
							{ input: args.input },
							{
								...options,
								...(args.aspectRatio === undefined
									? {}
									: { aspectRatio: args.aspectRatio }),
								...(args.size === undefined ? {} : { size: args.size }),
							},
						);
			const isError = result.stopReason !== "stop";
			const text = isError
				? result.errorMessage ||
					(result.stopReason === "aborted"
						? "Model request cancelled"
						: "Model request failed")
				: "answers" in result
					? "Classification complete"
					: "Image generation complete";
			return {
				output: [{ type: "text" as const, text }],
				...(isError
					? { isError: true }
					: {
							structuredOutput: JSON.parse(JSON.stringify(result)) as JsonValue,
						}),
				...(result.usage ? { usage: result.usage } : {}),
			};
		},
	});
}

async function discover(registry: Models, signal?: AbortSignal) {
	const options = signal ? { signal } : undefined;
	const [classifiers, images] = await Promise.all([
		registry.getAvailableOfType("classifier", undefined, options),
		registry.getAvailableOfType("image", undefined, options),
	]);
	const modelIds = (models: readonly { provider: string; id: string }[]) =>
		[...new Set(models.map(({ provider, id }) => provider + "/" + id))].sort();
	return {
		classify: {
			arguments:
				'{ action: "classify", model: string, state: JSON object, questions: Record<string, Question>, images?: Image[] }',
			models: modelIds(classifiers),
		},
		generate_images: {
			arguments:
				'{ action: "generate_images", model: string, input: (Text | Image)[], aspectRatio?: string, size?: string }',
			models: modelIds(images),
		},
		Question: [
			'{ type: "choice", instructions: string, criteria: Record<string, string> }',
			'{ type: "score", instructions: string, criteria: string[] }',
			'{ type: "bool", instructions: string, criteria: { true: string, false: string } }',
		],
		Text: '{ type: "text", text: string }',
		Image: '{ type: "image", mimeType: string, data: base64 string }',
		notes:
			"Use the exact provider/id. Supply at least one question and at least one criterion for choice or score. Image input, aspectRatio (e.g. 16:9), and size (e.g. 2K) depend on the model. Image generation needs at least one input block.",
	};
}

function resolveModel<T extends "classifier" | "image">(
	registry: Models,
	type: T,
	id: string,
) {
	const separator = id.indexOf("/");
	const model = registry.getModelOfType(
		type,
		id.slice(0, separator),
		id.slice(separator + 1),
	);
	if (!model)
		throw new Error(
			"Unknown " +
				type +
				" model " +
				JSON.stringify(id) +
				". Call tools.models({}) for available models.",
		);
	return model;
}
