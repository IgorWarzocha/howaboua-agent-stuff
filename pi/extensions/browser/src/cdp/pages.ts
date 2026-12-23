import type { CdpConnection, PageInfo } from "../shared/cdp/types.js";
import { asRecord } from "../shared/cdp/types.js";
import { pageInfo } from "../shared/cdp/pages.js";
export async function getPageTargets(
	cdp: CdpConnection,
	signal?: AbortSignal,
): Promise<PageInfo[]> {
	const response = asRecord(
		await cdp.send("Target.getTargets", {}, undefined, signal),
		"Target.getTargets response",
	);
	const targetInfos = response["targetInfos"];
	if (!Array.isArray(targetInfos)) {
		throw new Error("Target.getTargets response has no targetInfos");
	}
	return targetInfos
		.map((target) => pageInfo(target, "targetId"))
		.filter((target) => target.type === "page");
}

export function getDisplayedPages(targets: PageInfo[]): PageInfo[] {
	return targets.filter((target) => !target.url.startsWith("chrome://"));
}
