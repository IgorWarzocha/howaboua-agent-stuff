// Read only redacted publication fields, never arbitrary URLs from Site settings.
function record(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

export function publication(
	resource: unknown,
	action: unknown,
	output: unknown,
) {
	const deployment =
		resource === "deployment" ||
		(resource === "version" && action === "publish_private");
	if (
		(!deployment && resource !== "site" && resource !== "access") ||
		typeof output !== "string"
	)
		return;
	let envelope;
	try {
		envelope = record(JSON.parse(output));
	} catch {
		return;
	}
	const result = record(envelope?.["result"]) ?? envelope;
	const item = record(result?.["deployment"]) ?? result;
	const status = deployment ? item?.["status"] : undefined;
	const id = deployment ? item?.["id"] : undefined;
	return checkedPublication({
		title: result?.["title"] ?? id,
		status,
		url:
			item?.["current_live_url"] ??
			item?.["live_url"] ??
			(deployment ? item?.["url"] : undefined),
	});
}

export function checkedPublication(value: unknown) {
	const item = record(value);
	const raw = item?.["url"];
	const parsed =
		typeof raw === "string" && raw.length <= 2048 && !raw.includes("[redacted]")
			? URL.parse(raw)
			: null;
	const url =
		parsed?.protocol === "https:" && !parsed.username && !parsed.password
			? parsed.href
			: "";
	const status =
		typeof item?.["status"] === "string" ? item["status"].slice(0, 64) : "";
	const title =
		typeof item?.["title"] === "string" ? item["title"].slice(0, 160) : "";
	if (!url && !status) return;
	return { title, status, url };
}
