import { idOf } from "@earendil-works/pi-roam/v1";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	useHeld,
	useMessages,
	useThing,
	useThings,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import type { SessionPartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { OpenAIResponsesKind as Provider } from "../contract.ts";
import { messages } from "../messages.ts";
import type { QuotaSummary } from "./contract.ts";
import styles from "./footer.module.css";
import { UsageLine } from "./preference.ts";
import { useQuotaUsage } from "./usage.ts";

const model = ["model"] as const;
const none = [] as const;

/** What is left of the subscription, under the composer of a Codex model. */
export function CodexUsageLine(props: SessionPartProps) {
	const [shown] = usePreference(UsageLine);
	return shown ? <ForModel {...props} /> : null;
}

function ForModel({ session, conversation }: SessionPartProps) {
	const choice = useHeld(ConversationChoice, { session, conversation }, model);
	const provider =
		choice.kind === "ready" ? choice.held.data.model?.provider : undefined;
	const list = useThings(session, { kind: Provider });
	const row =
		list.kind === "ready"
			? list.rows.find((item) => item.thing === provider)
			: undefined;
	const hold = useThing(Provider, session, row && idOf(Provider, row), none);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const info = useWatch(held?.can.read?.info);
	const manage = held?.can.manageUsage;
	const native = useWatch(manage?.nativeSignIn);
	const subscription =
		native === null &&
		info?.providerType === "openai-codex" &&
		info.method === "oauth" &&
		info.status === "signedIn";
	const quota = useQuotaUsage(row?.thing, subscription ? manage : undefined);
	return quota ? <Usage quota={quota} /> : null;
}

function Usage({ quota }: { quota: QuotaSummary }) {
	const { t } = useMessages(messages);
	const [now, tick] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => tick(Date.now()), 60_000);
		return () => clearInterval(timer);
	}, []);
	const parts: string[] = [];
	const compact: string[] = [];
	for (const [minutes, name] of [
		[300, t("fiveHours")],
		[10080, t("weekly")],
	] as const) {
		const window = quota.windows.find((item) => item.minutes === minutes);
		if (!window || window.used < 0) continue;
		const left = Math.round(Math.max(0, 100 - window.used));
		const wait = window.reset * 1000 - now;
		const resets = wait > 0 ? duration(wait) : undefined;
		parts.push(t("quotaLeft", name, left, resets));
		compact.push(t("quotaCompact", duration(minutes * 60_000), left, resets));
	}
	if (quota.available > 0) {
		parts.push(t("resetCredits", quota.available));
		compact.push(t("shortCredits", quota.available));
	}
	if (!parts.length) return null;
	const summary = parts.join(" · ");
	return (
		<div className={styles["usage"]} title={summary}>
			<span>{summary}</span>
			{parts.length > 1 && (
				<span aria-hidden="true">{compact.join(" · ")}</span>
			)}
		</div>
	);
}

function duration(ms: number) {
	const minutes = Math.max(1, Math.round(ms / 60_000));
	if (minutes < 90) return minutes + "m";
	if (minutes < 60 * 48) return Math.round(minutes / 60) + "h";
	return Math.round(minutes / 1440) + "d";
}
