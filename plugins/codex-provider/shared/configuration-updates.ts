export function isUpdate(item: unknown): item is Record<string, unknown> {
	return (
		!!item &&
		typeof item === "object" &&
		!Array.isArray(item) &&
		"type" in item &&
		item.type === "configuration_update"
	);
}
export function collapseConfigurationUpdates(items: readonly unknown[]) {
	// Multiple selector presses before a response are one effective update.
	// Persisted records stay intact; never append adjacent native updates.
	const input: unknown[] = [];
	for (const item of items) {
		if (isUpdate(item) && isUpdate(input.at(-1))) input.pop();
		input.push(item);
	}
	return input;
}
