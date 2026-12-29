type ResponsesLiteModel = string | { id: string } | undefined;

function isGpt6ModelId(id: string | undefined): boolean {
	return /^(?:gpt-6-(?:astra|sol|luna)|gpt-6\.1-(?:sol|terra)|gpt-6\.2-(?:sol|astra)|gpt-6\.3-astra)$/i.test(
		id?.split("/").at(-1) ?? "",
	);
}

export function supportsResponsesLiteModel(model: ResponsesLiteModel): boolean {
	const modelId = typeof model === "string" ? model : model?.id;
	if (!modelId) return false;
	const id = modelId.includes("/")
		? (modelId.split("/").pop() ?? modelId)
		: modelId;
	return (
		isGpt6ModelId(id) ||
		/^(?:gpt-5\.6-(?:luna|terra|sol)|gpt-daybreak-(?:blue|red)-latest)$/.test(
			id.toLowerCase(),
		)
	);
}
/** True when a direct/custom model ID supports Codex Responses Lite framing. */
export function supportsProxyResponsesLite(
	modelId: string | undefined,
): boolean {
	const leaf = modelId?.split("/").at(-1) ?? "";
	return (
		isGpt6ModelId(leaf) || /^gpt-5\.6(?:-(?:luna|terra|sol))?$/i.test(leaf)
	);
}
