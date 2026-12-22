import { idOf } from "@earendil-works/pi-roam/v1";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	ActionRow,
	BoltIcon,
	ErrorLine,
	type Held,
	RefreshIcon,
	RowHeading,
	RowList,
	SettingsIcon,
	useHeld,
	useThing,
	useThings,
	useLinks,
	useAction,
	useWatch,
	ValueRow,
	plugin,
} from "@earendil-works/pi-roam/v1/web";
import {
	sidePart,
	type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { OpenAIResponsesKind as Provider } from "./contract.ts";
import { resolveFastModeServiceTier } from "./responses/request.ts";
import type { QuotaSummary, ResetSettings } from "./quota/contract.ts";
import { messages } from "./messages.ts";
import styles from "./panels.module.css";

export const dashboardPane = sidePart({
	token: plugin("howaboua.openai-responses").sidePart<undefined>("usage"),
	title: messages.message("dashboard"),
	icon: BoltIcon,
	component: Dashboard,
});
const fields = ["model"] as const;
const none = [] as const;
function Dashboard({ session, conversation }: SidePartProps<undefined>) {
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
	const links = useLinks();
	const info = useWatch(held?.can.read?.info);
	const mode = info?.providerType === "openai-codex" ? "codex" : "direct";
	const options = useWatch(held?.can.edit?.options);
	const manage = held?.can.manageUsage;
	const settings = useWatch(manage?.resets);
	for (const source of [choice, list, hold])
		if (source.kind === "failed") return <ErrorLine text={source.error} />;
	if (list.kind === "loading" || choice.kind === "loading") return null;
	if (!model || !row || !id)
		return (
			<div className={styles["pane"]}>
				Select a Howaboua Codex model in this conversation to see its dashboard.
			</div>
		);
	const subscription = mode === "codex" && info?.method === "oauth";
	return (
		<div className={styles["pane"]}>
			<RowHeading>{row.name}</RowHeading>
			<RowList>
				<ValueRow label={model.model} value={model.thinking + " reasoning"} />
				{info && (
					<ValueRow
						label={mode === "direct" ? "Direct" : "Codex"}
						value={info.status === "signedIn" ? "Connected" : "Sign in again"}
					/>
				)}
				{options && (mode === "codex" || options.codexFeatures) && (
					<ValueRow
						label="Service tier"
						value={
							resolveFastModeServiceTier(options.fast, model.model) ?? "Default"
						}
					/>
				)}
				{options && mode === "codex" && (
					<ValueRow label="Daybreak" value={options.daybreak ? "On" : "Off"} />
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
					<p>Quota access required.</p>
				))}
			<RowList>
				<ActionRow
					label="Provider settings"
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
	return (
		<>
			<RowHeading>Subscription</RowHeading>
			<RowList>
				<ActionRow
					Icon={RefreshIcon}
					label={pending ? "Refreshing…" : "Refresh limits"}
					disabled={pending}
					onChoose={() => refresh((n) => n + 1)}
				/>
				{quota?.plan && <ValueRow label="Plan" value={quota.plan} />}
			</RowList>
			{error !== undefined ? <ErrorLine text={error} /> : null}
			{data && (
				<small>
					{error || now - data.at > 360000 ? "Stale · " : ""}Updated{" "}
					{clockTime(data.at)}
				</small>
			)}
			{quota?.windows.map(({ name, minutes, used, reset }, i) => {
				const left = used < 0 ? undefined : Math.max(0, 100 - used);
				const period =
					minutes === 10080
						? "Weekly"
						: minutes === 300
							? "5h"
							: minutes
								? minutes + " min"
								: "";
				return (
					<section key={i} className={styles["row"]}>
						<div className={styles["line"]}>
							<strong>{[name, period].filter(Boolean).join(" · ")}</strong>
							<span>
								{left === undefined ? "Unavailable" : left + "% left"}
							</span>
						</div>
						{left !== undefined && (
							<progress
								aria-label={name + " " + period + " remaining"}
								max={100}
								value={left}
							/>
						)}
						{reset > 0 && (
							<small>
								{reset * 1000 <= now
									? "Reset due · refresh limits"
									: "Resets " + deadline(reset * 1000, now)}
							</small>
						)}
					</section>
				);
			})}
			<RowHeading>Reset credits</RowHeading>
			<RowList>
				{quota && (
					<ValueRow
						label="Available"
						value={
							quota.available < 0 ? "Unavailable" : String(quota.available)
						}
					/>
				)}
				{quota?.expires.map((at, i) => (
					<ValueRow key={i} label="Expires" value={deadline(at, now)} />
				))}
				<ValueRow
					label="Auto-redeem"
					value={
						settings.enabled ? settings.minutes + " min before expiry" : "Off"
					}
				/>
			</RowList>
		</>
	);
}
export function clockTime(at: number) {
	return new Date(at).toLocaleTimeString(undefined, { timeStyle: "short" });
}
function deadline(at: number, now: number) {
	const min = Math.ceil((at - now) / 60000);
	const date = new Date(at).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
	});
	return (
		date +
		" " +
		clockTime(at) +
		" · " +
		(min <= 0
			? "expired"
			: "in " +
				[
					min >= 1440 ? Math.floor(min / 1440) + "d" : "",
					min >= 60 ? Math.floor((min % 1440) / 60) + "h" : "",
					min % 60 ? (min % 60) + "m" : "",
				]
					.filter(Boolean)
					.join(" "))
	);
}
