import {
	arr,
	bool,
	described,
	int,
	nul,
	obj,
	oneOf,
	opt,
	str,
	union,
	type JsonValue,
} from "@earendil-works/pi-roam/v1";
import type { ImagegenAccess } from "../contract.ts";
import { imagegenFields } from "../shared/tool-copy.ts";
import { MAX_EDIT_IMAGES, OUTPUT_FORMATS } from "../shared/image-options.ts";

const SELECTOR_GUIDANCE =
	"Generate or edit images as session Image Things. Generate: prompt without selectors. Edit: prompt + one source (image_ids, local paths or recent image count). Export on explicit request only: export_path + one image_ids entry, nothing else";

const SHARED_PROPERTIES = {
	name: opt(
		described(
			str({ min: 1, max: 64 }),
			"Short descriptive Image Thing name without extension",
		),
	),
	image_ids: opt(
		described(
			arr(str({ min: 1, max: 128 }), { min: 1, max: MAX_EDIT_IMAGES }),
			"Image Thing IDs or screenshot handles in edit order",
		),
	),
	export_path: opt(
		described(str({ min: 1 }), "New file with original extension"),
	),
	prompt: opt(described(str(), imagegenFields.prompt)),
	transparent_background: opt(
		described(bool(), imagegenFields.transparent_background),
	),
	referenced_image_paths: opt(
		described(
			union([arr(str(), { max: MAX_EDIT_IMAGES }), nul()]),
			imagegenFields.referenced_image_paths,
		),
	),
	num_last_images_to_include: opt(
		described(
			union([int({ min: 1, max: MAX_EDIT_IMAGES }), nul()]),
			imagegenFields.num_last_images_to_include,
		),
	),
};

const CODEX_PARAMETERS = obj(SHARED_PROPERTIES);

const OPENAI_PARAMETERS = obj({
	...SHARED_PROPERTIES,
	output_format: opt(
		described(oneOf(...OUTPUT_FORMATS), imagegenFields.output_format),
	),
	size: opt(described(str(), imagegenFields.size)),
	gif: opt(
		described(
			obj({
				frame_count: opt(int({ min: 2, max: 64 })),
				frame_duration_ms: opt(
					described(int({ min: 20, max: 2000 }), "Multiples of 10"),
				),
			}),
			imagegenFields.gif,
		),
	),
});

export function usageDescription(access: ImagegenAccess): string {
	return access === "openai"
		? `${SELECTOR_GUIDANCE}. OpenAI API: output_format png, jpeg, webp, gif or svg (gif and svg for generation only), size and gif controls`
		: `${SELECTOR_GUIDANCE}. Codex OAuth: PNG only; put size and aspect ratio in the prompt. For non-PNG formats, size, or gif controls, request an override via pi__things__workspace__request({ kind: "howaboua.imagegen.settings", prefill: { input: { access: "openai" } } }) for human approval`;
}

export function imageToolContract(access: ImagegenAccess) {
	return {
		subject: (
			_args: unknown,
			result: { details?: JsonValue | undefined } | undefined,
		): Record<string, JsonValue> => {
			const data = result?.details;
			if (
				data &&
				typeof data === "object" &&
				!Array.isArray(data) &&
				Array.isArray(data["paths"]) &&
				JSON.stringify(data["paths"]).length < 950
			)
				return { paths: data["paths"] };
			const ids: string[] = [];
			if (
				data &&
				typeof data === "object" &&
				!Array.isArray(data) &&
				Array.isArray(data["ids"])
			)
				for (const id of data["ids"]) {
					if (
						typeof id !== "string" ||
						JSON.stringify({ ids: [...ids, id] }).length > 1024
					)
						break;
					ids.push(id);
				}
			return { ids };
		},
		description: `${access === "codex" ? usageDescription(access) : SELECTOR_GUIDANCE}. {} → usage. In code: string → text(result), image → generatedImage(result). MUST NOT print or serialize base64`,
		parameters: access === "openai" ? OPENAI_PARAMETERS : CODEX_PARAMETERS,
	};
}
