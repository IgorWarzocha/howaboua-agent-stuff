const NUMBERED = /^gpt-(\d+(?:\.\d+)*)(?:-(.+))?$/i;

/**
 * Keeps the newest version of each numbered GPT line: `gpt-6.3-astra` replaces `gpt-6.2-astra`, never `gpt-6.2-sol`.
 * Models without a version of that shape, such as `gpt-4o`, stay.
 */
export function latestModels<T extends { readonly model: string }>(
	models: readonly T[],
): T[] {
	const newest = new Map<string, string>();
	const numbered = models.map((info) => {
		const match = NUMBERED.exec(info.model);
		if (!match?.[1]) return { info };
		const line = (match[2] ?? "").toLowerCase();
		const version = match[1];
		const known = newest.get(line);
		if (known === undefined || compareVersions(version, known) > 0)
			newest.set(line, version);
		return { info, line, version };
	});
	return numbered
		.filter(
			({ line, version }) => line === undefined || newest.get(line) === version,
		)
		.map(({ info }) => info);
}

function compareVersions(a: string, b: string) {
	const left = a.split(".").map(Number);
	const right = b.split(".").map(Number);
	for (let at = 0; at < Math.max(left.length, right.length); at++) {
		const difference = (left[at] ?? 0) - (right[at] ?? 0);
		if (difference !== 0) return difference;
	}
	return 0;
}
