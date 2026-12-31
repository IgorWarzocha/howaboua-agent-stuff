import { idOf } from "@earendil-works/pi-roam/v1";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	ActionRow,
	BoltIcon,
	ErrorLine,
	type Held,
	inEffectOf,
	plugin,
	RefreshIcon,
	RowHeading,
	RowList,
	SettingsIcon,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useThing,
	useThings,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import {
	sidePart,
	type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { FastModeKind, OpenAIResponsesKind as Provider } from "./contract.ts";
import { SessionFast } from "./settings/session-fast.ts";
import { messages } from "./messages.ts";
import styles from "./panels.module.css";
import type { QuotaSummary, ResetSettings } from "./quota/contract.ts";
import {
	DEFAULT_OPENAI_OPTIONS,
	resolveFastModeServiceTier,
} from "./responses/request.ts";
import { resolveCodexModelFamily } from "./shared/fast-mode.ts";

export const dashboardPane = sidePart({
	token: plugin("howaboua.openai-responses").sidePart<undefined>("usage"),
	title: messages.message("dashboard"),
	icon: BoltIcon,
	component: Dashboard,
});
const fields = ["model"] as const;
const none = [] as const;

function Dashboard({ session, conversation }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const choice = useHeld(ConversationChoice, { session, conversation }, fields);
	const model = choice.kind === "ready" ? choice.held.data.model : undefined;
	const list = useThings(session, { kind: Provider });
	const row =
		list.kind === "ready"
			? list.rows.find((item) => item.thing === model?.provider)
			: undefined;
	const id = row && idOf(Provider, row);
	const hold = useThing(Provider, session, id, none);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const local = useHeld(
		SessionFast,
		id ? { session, provider: id } : undefined,
		["selection"],
	);
	const selection =
		local.kind === "ready" ? local.held.data.selection : undefined;
	const policies = useThings(session, { kind: FastModeKind });
	const effectivePolicy =
		policies.kind === "ready"
			? inEffectOf(policies.rows, FastModeKind.name)
			: undefined;
	const policy = useThing(
		FastModeKind,
		session,
		effectivePolicy && idOf(FastModeKind, effectivePolicy),
		none,
	);
	const heldPolicy = policy.kind === "ready" ? policy.held : undefined;
	const fastRules = useWatch(heldPolicy?.can.read?.rules);
	const links = useLinks();
	const info = useWatch(held?.can.read?.info);
	const mode = info?.providerType === "openai-codex" ? "codex" : "direct";
	const options = useWatch(held?.can.edit?.options);
	const manage = held?.can.manageUsage;
	const settings = useWatch(manage?.resets);
	const native = useWatch(held?.can.edit?.nativeSignIn ?? manage?.nativeSignIn);
	for (const source of [choice, list, hold])
		if (source.kind === "failed") return <ErrorLine text={source.error} />;
	if (list.kind === "loading" || choice.kind === "loading") return null;
	if (!model || !row || !id)
		return <div className={styles["pane"]}>{t("dashboardSelectModel")}</div>;
	const subscription = mode === "codex" && info?.method === "oauth" && !native;
	const family = resolveCodexModelFamily(model.model) ?? "other";
	const fastOverride =
		mode === "codex"
			? (selection?.tier ??
				fastRules?.find(
					(rule) => rule.provider === id && rule.family === family,
				)?.tier)
			: undefined;
	const fastReady =
		mode !== "codex" ||
		(selection &&
			policies.kind !== "loading" &&
			(!effectivePolicy ||
				(policy.kind !== "loading" &&
					(!heldPolicy?.can.read || fastRules !== undefined))));
	const serviceTier =
		fastReady &&
		((options && (mode === "codex" || options.codexFeatures)) ||
			(mode === "codex" && fastOverride !== undefined))
			? resolveFastModeServiceTier(
					options?.fast ?? DEFAULT_OPENAI_OPTIONS.fast,
					model.model,
					fastOverride,
				)
			: null;
	return (
		<div className={styles["pane"]}>
			<RowHeading>{row.name}</RowHeading>
			<RowList>
				<ValueRow
					label={model.model}
					value={t("dashboardReasoning", model.thinking)}
				/>
				{info && (
					<ValueRow
						label={t(
							mode === "direct" ? "dashboardModeDirect" : "dashboardModeCodex",
						)}
						value={t(
							native
								? "dashboardLinked"
								: info.status === "signedIn"
									? "dashboardConnected"
									: "signInAgainAction",
						)}
					/>
				)}
				{serviceTier !== null && (
					<ValueRow
						label={t("dashboardServiceTier")}
						value={t(
							serviceTier === "ultrafast"
								? "fastUltrafast"
								: serviceTier === "priority"
									? "fastPriority"
									: "dashboardTierDefault",
						)}
					/>
				)}
				{options && mode === "codex" && (
					<ValueRow
						label={t("daybreak")}
						value={t(
							options.daybreak === null
								? "scopeAutomatic"
								: options.daybreak
									? "dashboardOn"
									: "dashboardOff",
						)}
					/>
				)}
			</RowList>
			{subscription &&
				info.status === "signedIn" &&
				(manage && settings ? (
					<Limits
						key={id + settings.signIn}
						manage={manage}
						settings={settings}
					/>
				) : (
					<p>{t("dashboardQuotaAccessRequired")}</p>
				))}
			<RowList>
				<ActionRow
					label={t("dashboardProviderSettings")}
					Icon={SettingsIcon}
					onChoose={() =>
						links.open(
							{ kind: "thing", workspace: session, thing: id },
							{ kind: "settings" },
						)
					}
				/>
			</RowList>
		</div>
	);
}
type Manage = NonNullable<Held<typeof Provider.contract>["can"]["manageUsage"]>;
function Limits({
	manage,
	settings,
}: {
	manage: Manage;
	settings: ResetSettings;
}) {
	const { t } = useMessages(messages);
	const { overlap, error, pending } = useAction(manage);
	const [data, setData] = useState<{ quota: QuotaSummary; at: number }>();
	const [revision, refresh] = useState(0);
	const [now, tick] = useState(Date.now);
	useEffect(() => {
		let closed = false;
		async function read() {
			if (document.hidden) return;
			const result = await overlap((ctx) => manage.refreshUsage({}, ctx));
			if (!closed && result.kind === "done")
				setData({ quota: result.value, at: Date.now() });
		}
		const request = () => void read();
		request();
		const timer = setInterval(request, 300000);
		const clock = setInterval(() => tick(Date.now()), 30000);
		document.addEventListener("visibilitychange", request);
		return () => {
			closed = true;
			clearInterval(timer);
			clearInterval(clock);
			document.removeEventListener("visibilitychange", request);
		};
	}, [manage, overlap, revision]);
	const quota = data?.quota;
	function deadline(at: number) {
		const min = Math.ceil((at - now) / 60000);
		const date = new Date(at).toLocaleDateString(undefined, {
			month: "short",
			day: "numeric",
		});
		const time = clockTime(at);
		return min <= 0
			? t("dashboardDeadlineExpired", date, time)
			: t("dashboardDeadlineIn", date, time, min);
	}
	return (
		<>
			<RowHeading>{t("dashboardSubscription")}</RowHeading>
			<RowList>
				<ActionRow
					Icon={RefreshIcon}
					label={t(pending ? "dashboardRefreshing" : "dashboardRefreshLimits")}
					disabled={pending}
					onChoose={() => refresh((n) => n + 1)}
				/>
				{quota?.plan && <ValueRow label={t("quotaPlan")} value={quota.plan} />}
			</RowList>
			{error !== undefined ? <ErrorLine text={error} /> : null}
			{data && (
				<small>
					{t(
						error || now - data.at > 360000
							? "dashboardUpdatedStale"
							: "dashboardUpdated",
						clockTime(data.at),
					)}
				</small>
			)}
			{quota?.windows.map(({ name, minutes, used, reset }, i) => {
				const left = used < 0 ? undefined : Math.max(0, 100 - used);
				const period = minutes ? t("dashboardMinutes", minutes) : "";
				const heading = [name, period].filter(Boolean).join(" · ");
				return (
					<section key={i} className={styles["row"]}>
						<div className={styles["line"]}>
							<strong>{heading}</strong>
							<span>
								{left === undefined
									? t("quotaUnknown")
									: t("dashboardPercentLeft", left)}
							</span>
						</div>
						{left !== undefined && (
							<progress
								aria-label={t(
									"dashboardRemainingLabel",
									[name, period].filter(Boolean).join(" "),
								)}
								max={100}
								value={left}
							/>
						)}
						{reset > 0 && (
							<small>
								{reset * 1000 <= now
									? t("dashboardResetDue")
									: t("dashboardResetsAt", deadline(reset * 1000))}
							</small>
						)}
					</section>
				);
			})}
			<RowHeading>{t("quotaResets")}</RowHeading>
			<RowList>
				{quota && (
					<ValueRow
						label={t("dashboardAvailable")}
						value={
							quota.available < 0 ? t("quotaUnknown") : String(quota.available)
						}
					/>
				)}
				{quota?.expires.map((at, i) => (
					<ValueRow key={i} label={t("quotaExpires")} value={deadline(at)} />
				))}
				<ValueRow
					label={t("dashboardAutoRedeem")}
					value={
						settings.enabled
							? t("dashboardBeforeExpiry", settings.minutes)
							: t("dashboardOff")
					}
				/>
			</RowList>
		</>
	);
}
export function clockTime(at: number) {
	return new Date(at).toLocaleTimeString(undefined, { timeStyle: "short" });
}
