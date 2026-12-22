// Keep a short list of sources, never page bodies, in a script call's subject.
export function sources(value: unknown, budget = Infinity) {
	const links = new Map<string, { url: string; title: string }>();
	if (!Array.isArray(value)) return [];
	for (const group of value) {
		const entries: unknown[] = Array.isArray(group?.entries)
			? group.entries
			: [group];
		for (const entry of entries) {
			if (
				!entry ||
				typeof entry !== "object" ||
				!("url" in entry) ||
				typeof entry.url !== "string" ||
				entry.url.length > 2048
			)
				continue;
			const url = URL.parse(entry.url);
			if (
				!url ||
				!["http:", "https:"].includes(url.protocol) ||
				url.username ||
				url.password ||
				links.has(url.href)
			)
				continue;
			const title =
				"title" in entry && typeof entry.title === "string"
					? entry.title.trim().slice(0, 160)
					: "";
			const link = { url: url.href, title: title || url.hostname };
			if (
				budget !== Infinity &&
				JSON.stringify({ sources: [...links.values(), link] }).length > budget
			)
				continue;
			links.set(url.href, link);
			if (links.size === 4) return [...links.values()];
		}
	}
	return [...links.values()];
}
