import { idOf } from "@earendil-works/pi-roam/v1";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Held,
	useAction,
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
import styles from "../panels.module.css";
import type { QuotaSummary } from "./contract.ts";
import { UsageLine } from "./preference.ts";

const REFRESH_MS = 5 * 60_000;
const model = ["model"] as const;
const none = [] as const;
type Manage = NonNullable<Held<typeof Provider.contract>["can"]["manageUsage"]>;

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
	// Only people who may manage usage hold this.
	const manage = held?.can.manageUsage;
	return manage &&
		info?.providerType === "openai-codex" &&
		info.method === "oauth" &&
		info.status === "signedIn" ? (
		<Left manage={manage} />
	) : null;
}

function Left({ manage }: { manage: Manage }) {
	const { t } = useMessages(messages);
	const { overlap } = useAction(manage);
	const [quota, setQuota] = useState<QuotaSummary>();
	const [now, tick] = useState(Date.now);
	useEffect(() => {
		let closed = false;
		async function read() {
			if (document.hidden) return;
			const result = await overlap((ctx) => manage.refreshUsage({}, ctx));
			if (!closed && result.kind === "done") setQuota(result.value);
		}
		const request = () => void read();
		request();
		const timers = [
			setInterval(request, REFRESH_MS),
			setInterval(() => tick(Date.now()), 60_000),
		];
		document.addEventListener("visibilitychange", request);
		return () => {
			closed = true;
			for (const timer of timers) clearInterval(timer);
			document.removeEventListener("visibilitychange", request);
		};
	}, [manage, overlap]);
	const parts = (
		[
			[300, t("fiveHours")],
			[10080, t("weekly")],
		] as const
	).flatMap(([minutes, name]) => {
		const window = quota?.windows.find((w) => w.minutes === minutes);
		if (!window || window.used < 0) return [];
		const left = Math.round(Math.max(0, 100 - window.used));
		const wait = window.reset * 1000 - now;
		return [t("quotaLeft", name, left, wait > 0 ? duration(wait) : undefined)];
	});
	if (quota && quota.available > 0)
		parts.push(t("resetCredits", quota.available));
	return parts.length ? (
		<div className={styles["usageLine"]}>{parts.join(" · ")}</div>
	) : null;
}

function duration(ms: number) {
	const minutes = Math.max(1, Math.round(ms / 60_000));
	if (minutes < 90) return minutes + "m";
	if (minutes < 60 * 48) return Math.round(minutes / 60) + "h";
	return Math.round(minutes / 1440) + "d";
}
