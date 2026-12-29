import { sleep } from "./timing.ts";
import { asRecord, asString, type PageInfo } from "./types.ts";
import { assertHttpUrl } from "./url.ts";

// HTTP discovery calls the target identifier id. CDP uses targetId.
export function pageInfo(value: unknown, idKey: "id" | "targetId"): PageInfo {
	const record = asRecord(value, "CDP target");
	return {
		targetId: asString(record[idKey], "targetId"),
		title: typeof record["title"] === "string" ? record["title"] : "",
		url: asString(record["url"], "target URL"),
		...(typeof record["type"] === "string" ? { type: record["type"] } : {}),
		...(typeof record["openerId"] === "string"
			? { openerId: record["openerId"] }
			: {}),
	};
}

export function assertOpenUrl(url: string): void {
	if (url !== "about:blank") assertHttpUrl(url);
}

export async function waitForOpenedTarget(
	requestedUrl: string,
	readUrl: () => Promise<string | undefined>,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<string> {
	signal?.throwIfAborted();
	if (requestedUrl === "about:blank") return requestedUrl;
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const url = await readUrl();
		signal?.throwIfAborted();
		if (url && url !== "about:blank") return url;
		await sleep(100, signal);
	}
	throw new Error("New tab did not begin navigating to " + requestedUrl);
}
