export function resolveCodexModelFamily(
	modelId: string | undefined,
): "astra" | "sol" | "terra" | "luna" | undefined {
	const id = modelId?.split("/").at(-1)?.trim().toLowerCase();
	// The backend's reserve route is Luna without a family suffix.
	if (id === "gpt-reserve") return "luna";
	const family = /^gpt-\d+(?:\.\d+)*-(astra|sol|terra|luna)(?:-|$)/.exec(
		id ?? "",
	)?.[1];
	return family === "astra" ||
		family === "sol" ||
		family === "terra" ||
		family === "luna"
		? family
		: undefined;
}

export function supportsUltrafastModel(modelId: string | undefined): boolean {
	const leaf = modelId?.split("/").at(-1)?.trim().toLowerCase();
	// GPT-6.3 Astra supports Fast (priority) mode, not Ultrafast mode.
	return !leaf || !/^gpt-6\.3-astra(?:$|[-@])/.test(leaf);
}
