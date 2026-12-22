import {
	bool,
	union,
	int,
	obj,
	opt,
	SessionId,
	str,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type Dashboard,
	GitHubWatchSettingsId,
	type WatchSummary,
} from "../contract.ts";
import { Pin, TargetSchema, SnapshotFields } from "../protocol.ts";
import type { WebhookEvent } from "../webhook/webhook.ts";

export const scope = { session: SessionId, settings: GitHubWatchSettingsId };
export const owner = { session: SessionId, conversation: ConversationKey };
export const config = {
	settings: GitHubWatchSettingsId,
	host: str(),
	timeoutSeconds: int(),
	pollIntervalMinutes: int(),
};
export const Stored = obj({
	...owner,
	...config,
	id: str(),
	target: TargetSchema,
	pin: Pin,
	nextCheckAt: int(),
	snapshot: obj({
		...SnapshotFields,
		// V3 stored only presence. Preserve it until the first successful refresh.
		reviewQuota: union([SnapshotFields.reviewQuota, bool()]),
	}),
	firstCheck: bool(),
	manualPause: opt(bool()),
	error: opt(str()),
	lastCheckAt: opt(int()),
	lastDeliveryAt: opt(int()),
	installation: opt(int()),
	retries: opt(int()),
});
export type Stored = Static<typeof Stored>;

const reconciliation = 15 * 60_000;
export function paused(w: Stored) {
	return !!(w.error || w.manualPause);
}
export function interval(minutes: number) {
	return minutes * 60_000;
}
function hybrid(w: Stored, configured: boolean, now: number) {
	return (
		configured &&
		w.installation !== undefined &&
		w.lastDeliveryAt !== undefined &&
		now < w.lastDeliveryAt + reconciliation
	);
}
export function nextCheck(w: Stored, configured: boolean, now: number) {
	if (hybrid(w, configured, now) && w.lastDeliveryAt !== undefined)
		return w.lastDeliveryAt + reconciliation;
	return now + interval(w.pollIntervalMinutes);
}

export function nudge(w: Stored, event: WebhookEvent, now: number) {
	if (w.host !== "github.com") return false;
	if ("repo" in event) {
		if (
			w.target.repo !== event.repo.toLowerCase() ||
			w.target.kind !== event.kind ||
			w.target.number !== event.number
		)
			return false;
		w.installation = event.installation;
		w.lastDeliveryAt = now;
	} else {
		if (
			w.installation !== event.installation ||
			(event.removed &&
				!event.removed.some((repo) => repo.toLowerCase() === w.target.repo))
		)
			return false;
		delete w.installation;
	}
	if (!paused(w) && !w.retries) w.nextCheckAt = Math.min(w.nextCheckAt, now);
	return true;
}

export function summary(w: Stored): WatchSummary {
	const quota = w.snapshot.reviewQuota;
	return {
		...w.target,
		nextCheckAt: w.nextCheckAt,
		paused: paused(w),
		...(w.error ? { error: w.error } : {}),
		...(w.snapshot.headSha ? { headSha: w.snapshot.headSha } : {}),
		unresolved: w.snapshot.unresolved.length,
		reviewQuota: typeof quota === "boolean" ? quota : quota.length > 0,
		...(Array.isArray(quota) && { reviewQuotaCount: quota.length }),
	};
}
export function row(w: Stored): Dashboard["watches"][number] {
	return {
		...summary(w),
		id: w.id,
		conversation: w.conversation,
		...(w.lastCheckAt !== undefined ? { lastCheckAt: w.lastCheckAt } : {}),
		...(w.snapshot.ci ? { ci: w.snapshot.ci } : {}),
	};
}
