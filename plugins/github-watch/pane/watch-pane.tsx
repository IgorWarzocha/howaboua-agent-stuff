import { idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type Held,
	NotAvailable,
	useAction,
	useHeld,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { usePaneConversations } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import { type Control, WatchRow } from "./watch-row.tsx";
import {
	type GitHubWatchSettingsId,
	GitHubWatchSettingsKind as Settings,
	WatchDashboard,
} from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./watch.module.css";

const NO_READ = [] as const;
const DASHBOARD_READ = ["dashboard"] as const;
type Manage = NonNullable<Held<typeof Settings.contract>["can"]["manage"]>;

export function WatchPane({ session }: { session: SessionId }) {
	const list = useThings(session, { kind: Settings });
	const row =
		list.kind === "ready"
			? list.rows.findLast((item) => !item.hidden)
			: undefined;
	const id = row && idOf(Settings, row);
	const hold = useThing(Settings, session, id, NO_READ);
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind === "loading") return null;
	if (!id) return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "loading") return null;
	const manage = hold.kind === "ready" ? hold.held.can.manage : undefined;
	return manage ? (
		<Watches
			key={session + ":" + id}
			session={session}
			settings={id}
			manage={manage}
		/>
	) : (
		<NotAvailable />
	);
}

function Watches({
	session,
	settings,
	manage,
}: {
	session: SessionId;
	settings: GitHubWatchSettingsId;
	manage: Manage;
}) {
	const { t } = useMessages(messages);
	const conversations = usePaneConversations(session);
	const dash = useHeld(WatchDashboard, { session, settings }, DASHBOARD_READ);
	const write = useAction(manage);
	const [stale, setStale] = useState(false);

	if (dash.kind === "failed") return <ErrorLine text={dash.error} />;
	if (dash.kind === "loading") {
		return <div className={styles["pane"]}>{t("loading")}</div>;
	}
	if (dash.kind !== "ready") return <NotAvailable />;

	const data = dash.held.data.dashboard;
	async function control(id: string, action: Control) {
		setStale(false);
		const result = await write.run((ctx) =>
			manage.control({ session, id, action }, ctx),
		);
		setStale(result.kind === "done" && !result.value);
	}
	const notice = write.error ?? (stale ? t("changed") : undefined);
	const groups = Map.groupBy(data.watches, (watch) => watch.repo);
	return (
		<div className={styles["pane"]}>
			{notice !== undefined && <ErrorLine text={notice} />}
			{!groups.size ? t("empty") : null}
			{[...groups].map(([repo, watches]) => (
				<section key={repo}>
					<h3 className={styles["repo"]}>{repo}</h3>
					{watches.map((watch) => {
						const owner =
							conversations.kind === "ready"
								? conversations.conversations.find(
										(c) => c.conversation === watch.conversation,
									)
								: undefined;
						return (
							<WatchRow
								key={watch.id}
								watch={watch}
								owner={
									owner?.kind === "main" ? undefined : owner?.name || undefined
								}
								control={data.canControl ? control : undefined}
								pending={write.pending}
							/>
						);
					})}
				</section>
			))}
		</div>
	);
}
