import { idOf } from "@earendil-works/pi-roam/v1";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Held,
	Popover,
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

/** What is left of the subscription, in the existing row of composer controls. */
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
	const native = useWatch(manage?.nativeSignIn);
	const resets = useWatch(manage?.resets);
	return manage &&
		native === null &&
		resets &&
		row &&
		info?.providerType === "openai-codex" &&
		info.method === "oauth" &&
		info.status === "signedIn" ? (
		<Usage key={row.thing + resets.signIn} manage={manage} />
	) : null;
}

function useQuota(manage: Manage) {
	const { overlap } = useAction(manage);
	const [quota, setQuota] = useState<QuotaSummary>();
	const [now, tick] = useState(Date.now);
	useEffect(() => {
		let reading = false;
		let closed = false;
		async function read() {
			if (document.hidden || reading) return;
			reading = true;
			const result = await overlap((ctx) => manage.refreshUsage({}, ctx));
			reading = false;
			if (!closed) setQuota(result.kind === "done" ? result.value : undefined);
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
	return { quota, now };
}

function Usage({ manage }: { manage: Manage }) {
	const { t } = useMessages(messages);
	const { quota, now } = useQuota(manage);
	if (!quota) return null;

	const parts: string[] = [];
	let tightest: { left: number; label: string } | undefined;
	const periods = [
		[300, t("fiveHours")],
		[10080, t("weekly")],
	] as const;
	for (const [minutes, name] of periods) {
		const window = quota.windows.find((w) => w.minutes === minutes);
		if (!window || window.used < 0) continue;
		const left = Math.round(Math.max(0, 100 - window.used));
		const wait = window.reset * 1000 - now;
		parts.push(
			t("quotaLeft", name, left, wait > 0 ? duration(wait) : undefined),
		);
		if (!tightest || left < tightest.left)
			tightest = {
				left,
				label: t("quotaLeft", duration(minutes * 60_000), left),
			};
	}
	if (quota.available > 0) parts.push(t("resetCredits", quota.available));
	if (!parts.length) return null;
	const summary = parts.join(" · ");
	return (
		<div className={styles["usageLine"]}>
			<Popover.Root>
				<Popover.Trigger
					className={styles["usage"]}
					aria-label={summary}
					data-parts={parts.length}
				>
					<span className={styles["full"]}>{summary}</span>
					<span className={styles["compact"]}>
						{tightest?.label ?? parts[0]}
					</span>
				</Popover.Trigger>
				<Popover.Portal>
					<Popover.Positioner side="top">
						<Popover.Popup initialFocus={false} finalFocus={false}>
							<Popover.Title>{t("usage")}</Popover.Title>
							{parts.map((part) => (
								<div key={part}>{part}</div>
							))}
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
		</div>
	);
}

function duration(ms: number) {
	const minutes = Math.max(1, Math.round(ms / 60_000));
	if (minutes < 90) return minutes + "m";
	if (minutes < 60 * 48) return Math.round(minutes / 60) + "h";
	return Math.round(minutes / 1440) + "d";
}
