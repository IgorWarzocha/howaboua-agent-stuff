const commands = ["search_query", "image_query", "open", "click", "find"];

function target(command: string, item: unknown) {
	if (!item || typeof item !== "object") return "";
	if (command === "search_query" || command === "image_query")
		return "q" in item && typeof item.q === "string" ? item.q.trim() : "";
	if (!("ref_id" in item) || typeof item.ref_id !== "string") return "";
	const ref = item.ref_id.trim();
	const url = URL.parse(ref);
	const page = url ? url.hostname + url.pathname : ref;
	if (command === "click" && "id" in item && typeof item.id === "number")
		return "link " + item.id + " in " + page;
	if (
		command === "find" &&
		"pattern" in item &&
		typeof item.pattern === "string"
	)
		return "'" + item.pattern.trim() + "' in " + page;
	return page;
}

export function activity(args: Record<string, unknown>) {
	let command = "";
	let detail = "";
	let count = 0;
	for (const key of commands) {
		const batch = args[key];
		if (!Array.isArray(batch) || !batch.length) continue;
		command = count ? "mixed" : key;
		count += batch.length;
		if (command !== "mixed") detail = target(key, batch[0]).slice(0, 120);
	}
	return { command, count, target: command === "mixed" ? "" : detail };
}
