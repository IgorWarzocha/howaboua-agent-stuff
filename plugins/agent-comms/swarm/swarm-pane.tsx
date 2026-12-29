// The Swarm side pane: how far the goal is, what the agents say, who they are and who talks to whom.

import { IconButton } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	CloseIcon,
	ErrorLine,
	StopCircleIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import type { SwarmSpot, SwarmTab } from "../contract.web.ts";
import { messages } from "../messages.ts";
import { BoardTab } from "./board-tab.tsx";
import { useCrew } from "./crew.ts";
import { GraphTab } from "./graph-tab.tsx";
import { MembersTab } from "./members-tab.tsx";
import { OverviewTab } from "./overview-tab.tsx";
import { partsOf } from "./pieces.ts";
import { StartSwarm } from "./start-swarm.tsx";
import css from "./swarm.module.css";
import { useSwarm } from "./use-swarm.ts";

export function SwarmPaneView({
	session,
	conversation,
	route,
}: SidePartProps<SwarmSpot>) {
	const { t } = useMessages(messages);
	const { swarm, error, send, unavailable } = useSwarm(session);
	const crew = useCrew(session, swarm);
	const [failure, setFailure] = useState<string>();
	const [thread, setThread] = useState<string>();
	const [replacing, setReplacing] = useState<string>();
	const tab = route.value.tab ?? "overview";
	const show = (next: SwarmTab) => route.replace({ tab: next });

	const run = async (work: () => Promise<unknown> | undefined) => {
		setFailure(undefined);
		try {
			await work();
			return true;
		} catch (cause) {
			setFailure(cause instanceof Error ? cause.message : String(cause));
			return false;
		}
	};
	const problem = failure ?? error;
	const start = send ? (
		<StartSwarm
			start={(title, task) =>
				void run(async () => {
					await send.startSwarm(
						{ conversation, title, task },
						BACKGROUND_CONTEXT,
					);
					setReplacing(undefined);
					setThread(undefined);
					show("overview");
				})
			}
		/>
	) : null;

	if (!swarm)
		return (
			<section className={css["pane"]} data-swarm-empty="">
				{problem ? <ErrorLine text={problem} /> : null}
				{unavailable !== "ready" && unavailable !== "loading" ? (
					<ErrorLine text={t("boardUnavailable")} />
				) : null}
				{swarm === null ? start : null}
			</section>
		);

	const drafting = !swarm.swarm.active && replacing === swarm.swarm.threadId;
	const toggleLabel = drafting ? t("cancel") : t("startSwarm");
	const parts = partsOf(swarm);
	const pieces = parts.reduce((sum, part) => sum + part.pieces.length, 0);
	const done = parts.reduce((sum, part) => sum + part.done, 0);
	const tabs: readonly [SwarmTab, string, number | undefined][] = [
		["overview", t("tabOverview"), swarm.needs.length || undefined],
		["board", t("tabBoard"), swarm.posts.length],
		[
			"members",
			t("tabMembers"),
			crew.filter((member) => member.state !== "gone").length,
		],
		["graph", t("tabGraph"), undefined],
	];
	return (
		<section className={css["pane"]} data-main-foot="" data-swarm-board="">
			<header className={css["header"]}>
				<strong title={swarm.swarm.title}>{swarm.swarm.title}</strong>
				<span className={css["count"]}>
					{swarm.swarm.active
						? pieces > 0
							? t("doneOf", done, pieces)
							: null
						: t("stopped")}
				</span>
				{swarm.swarm.active && send ? (
					<IconButton
						aria-label={t("stopSwarm")}
						onClick={() =>
							void run(() => send.stopSwarm({}, BACKGROUND_CONTEXT))
						}
						title={t("stopSwarm")}
					>
						<StopCircleIcon />
					</IconButton>
				) : send ? (
					<IconButton
						aria-label={toggleLabel}
						title={toggleLabel}
						onClick={() => {
							setFailure(undefined);
							setReplacing(drafting ? undefined : swarm.swarm.threadId);
						}}
					>
						{drafting ? <CloseIcon /> : <AddIcon />}
					</IconButton>
				) : null}
			</header>
			{drafting ? start : null}
			<div className={css["tabs"]} role="tablist">
				{tabs.map(([name, label, count]) => (
					<button
						aria-selected={tab === name}
						data-alert={
							name === "overview" && count !== undefined ? "" : undefined
						}
						data-testid={"swarm-tab-" + name}
						key={name}
						onClick={() => show(name)}
						role="tab"
						type="button"
					>
						{label}
						{count === undefined ? null : <span>{count}</span>}
					</button>
				))}
			</div>
			{problem ? <ErrorLine text={problem} /> : null}
			{tab === "overview" ? (
				<OverviewTab
					crew={crew}
					openThread={(id) => {
						setThread(id);
						show("board");
					}}
					swarm={swarm}
				/>
			) : null}
			{tab === "board" ? (
				<BoardTab
					chooseThread={setThread}
					conversation={conversation}
					crew={crew}
					publish={
						send
							? (id, text) =>
									run(() =>
										send.publishBoard(
											{ target: { thread: id }, text },
											BACKGROUND_CONTEXT,
										),
									)
							: undefined
					}
					session={session}
					swarm={swarm}
					thread={thread}
				/>
			) : null}
			{tab === "members" ? <MembersTab crew={crew} /> : null}
			{tab === "graph" ? <GraphTab crew={crew} swarm={swarm} /> : null}
		</section>
	);
}
