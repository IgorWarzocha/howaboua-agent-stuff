import { Button, Stack } from "@earendil-works/elanor-react";
import {
	type SessionId,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	NotAvailable,
	useHeld,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type Routine, RoutinesPage } from "../contract.ts";
import { messages } from "../messages.ts";
import { isEventSchedule } from "../schedule.ts";
import { type Calls, RoutineRow } from "./routine-row.tsx";
import styles from "./pane.module.css";

const READ = ["routines"] as const;
const GROUPS = ["attention", "suggested", "active", "paused", "done"] as const;

function groupOf({ nextAt, paused, recent, schedule, state }: Routine) {
	if (state === "suggested") return "suggested";
	if (recent[0]?.ending === "failed") return "attention";
	if (paused) return "paused";
	return nextAt === 0 && !isEventSchedule(schedule) ? "done" : "active";
}

/**
 * The routines by group, as the side pane and the routines page draw them. `session`: the chat they stand beside;
 * left out, each names its chat. `empty`: the words where there is none.
 */
export function RoutineList({
	routines,
	calls,
	empty,
	row: Row = RoutineRow,
	session,
}: {
	readonly routines: readonly Routine[];
	readonly calls: Calls;
	readonly empty: string;
	readonly row?: typeof RoutineRow;
	readonly session?: SessionId;
}) {
	const { t } = useMessages(messages);
	if (routines.length === 0) return <p data-routines-empty="">{empty}</p>;
	const groups = Map.groupBy(routines, groupOf);
	return GROUPS.map((group) => {
		const items = groups.get(group);
		return (
			items && (
				<section data-routines-group={group} key={group}>
					<h3 className={styles["group"]}>{t(group)}</h3>
					{items.map((routine) => (
						<Row
							calls={calls}
							chat={
								routine.session === session ? undefined : (
									<Chat session={routine.session} />
								)
							}
							key={routine.id}
							routine={routine}
						/>
					))}
				</section>
			)
		);
	});
}

export function RoutinesPane({ session }: { session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(RoutinesPage, {}, READ);
	const [everywhere, setEverywhere] = useState(false);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "loading") return null;
	if (hold.kind !== "ready") return <NotAvailable />;
	const all = hold.held.data.routines;
	const here = all.filter((routine) => routine.session === session);
	const shown = everywhere ? all : here;
	return (
		<div className={styles["pane"]}>
			<Stack direction="row" gap="small">
				{([false, true] as const).map((wide) => (
					<Button
						aria-pressed={everywhere === wide}
						hierarchy={everywhere === wide ? "secondary" : "tertiary"}
						key={String(wide)}
						onClick={() => setEverywhere(wide)}
					>
						{t(wide ? "everywhere" : "thisChat")}{" "}
						{(wide ? all : here).length || ""}
					</Button>
				))}
			</Stack>
			<RoutineList
				calls={hold.held.plain as Calls}
				empty={t(everywhere ? "emptyAnywhere" : "empty")}
				routines={shown}
				session={session}
			/>
		</div>
	);
}

/** The chat a routine belongs to. */
function Chat({ session }: { session: SessionId }) {
	// A session is a workspace with the same id.
	const workspace = session as unknown as WorkspaceId;
	const hold = useHeld(Workspace, { workspace }, ["info"]);
	const links = useLinks();
	const target = { kind: "workspace", workspace } as const;
	const name = hold.kind === "ready" ? hold.held.data.info.name : "";
	return (
		<a
			href={links.href(target)}
			onClick={(event) => {
				if (event.metaKey || event.ctrlKey || event.shiftKey) return;
				event.preventDefault();
				links.open(target);
			}}
		>
			{name}
		</a>
	);
}
