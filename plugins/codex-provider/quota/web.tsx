// Usage is fetched when an administrator opens it or asks again.
import { useCallback, useEffect, useState } from "react";
import {
	ActionRow,
	ErrorLine,
	PickRow,
	RefreshIcon,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import {
	type PreferenceControlProps,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import type { OpenAIResponsesKind } from "../contract.ts";
import type { QuotaSummary, ResetSettings } from "./contract.ts";
import { messages } from "../messages.ts";
import { UsageLine } from "./preference.ts";

export function UsageLinePreference(props: PreferenceControlProps) {
	const [checked, set] = usePreference(UsageLine);
	const action = useAction();
	return (
		<>
			<SwitchRow
				{...props}
				checked={checked}
				disabled={action.pending}
				onChange={(next) => void action.run((ctx) => set(next, ctx))}
			/>
			{action.error && <ErrorLine text={action.error} />}
		</>
	);
}

function time(ms: number) {
	return new Date(ms).toLocaleString(undefined, {
		dateStyle: "medium",
		timeStyle: "short",
	});
}
export function QuotaSettings({
	held,
	readOnly,
}: Pick<ThingSettingsProps<typeof OpenAIResponsesKind>, "held" | "readOnly">) {
	const { t } = useMessages(messages);
	const manage = held.can.manageUsage;
	const settings = useWatch(manage?.resets);
	const action = useAction(held);
	const [last, setUsage] = useState<{
		signIn: string;
		summary: QuotaSummary;
	}>();
	const usage =
		last && last.signIn === settings?.signIn ? last.summary : undefined;
	const signIn = settings?.signIn;
	const { run } = action;
	const check = useCallback(() => {
		if (!manage || signIn === undefined || readOnly) return;
		void run(async (ctx) =>
			setUsage({ signIn, summary: await manage.refreshUsage({}, ctx) }),
		);
	}, [manage, signIn, readOnly, run]);
	useEffect(check, [check]);
	if (!manage || !settings || readOnly) return null;
	const save = (next: ResetSettings) =>
		void action.run((ctx) => manage.setResets(next, ctx));
	return (
		<>
			<RowList>
				<ActionRow
					label={t("refreshUsage")}
					Icon={RefreshIcon}
					disabled={action.pending}
					onChoose={check}
				/>
				{usage?.plan ? (
					<ValueRow label={t("quotaPlan")} value={usage.plan} />
				) : null}
				{usage?.windows.map(({ name, minutes, used, reset }, i) => (
					<ValueRow
						key={i}
						label={
							minutes === 10080
								? name + " · Weekly"
								: minutes === 300
									? name + " · 5h"
									: minutes
										? name + " · " + minutes + " " + t("quotaMinutes")
										: name
						}
						value={
							[
								used >= 0 ? used + "% " + t("quotaUsed") : "",
								reset ? t("quotaReset") + " " + time(reset * 1000) : "",
							]
								.filter(Boolean)
								.join(" · ") || t("quotaUnknown")
						}
					/>
				))}
				{usage ? (
					<ValueRow
						label={t("quotaResets")}
						value={
							usage.available >= 0 ? String(usage.available) : t("quotaUnknown")
						}
					/>
				) : null}
				{usage?.expires.map((expiry, i) => (
					<ValueRow key={i} label={t("quotaExpires")} value={time(expiry)} />
				))}
				<SwitchRow
					label={t("autoRedeem")}
					description={t("autoRedeemLine")}
					checked={settings.enabled}
					{...(action.pending
						? {}
						: { onChange: (enabled) => save({ ...settings, enabled }) })}
				/>
				<PickRow
					label={t("beforeExpiry")}
					presentation="dropdown"
					value={settings.minutes}
					options={(["60", "30", "15", "5"] as const).map((value) => ({
						value,
						label: value + " " + t("quotaMinutes"),
					}))}
					pending={action.pending}
					onPick={(minutes) => save({ ...settings, minutes })}
				/>
			</RowList>
			{action.error !== undefined ? <ErrorLine text={action.error} /> : null}
		</>
	);
}
