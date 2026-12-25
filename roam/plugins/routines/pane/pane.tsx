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
import { type Calls, RoutineRow } from "./routine-row.tsx";
import styles from "./pane.module.css";

const READ = ["routines"] as const;
const GROUPS = ["attention", "suggested", "active", "paused", "done"] as const;

function groupOf({ nextAt, paused, recent, state }: Routine) {
	if (state === "suggested") return "suggested";
	if (recent[0]?.ending === "failed") return "attention";
	if (paused) return "paused";
	return nextAt === 0 ? "done" : "active";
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
	const groups = Map.groupBy(shown, groupOf);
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
			{shown.length === 0 && <p>{t(everywhere ? "emptyAnywhere" : "empty")}</p>}
			{GROUPS.map((group) => {
				const items = groups.get(group);
				return (
					items && (
						<section key={group}>
							<h3 className={styles["group"]}>{t(group)}</h3>
							{items.map((routine) => (
								<RoutineRow
									key={routine.id}
									routine={routine}
									calls={hold.held.plain as Calls}
									chat={
										routine.session === session ? undefined : (
											<Chat session={routine.session} />
										)
									}
								/>
							))}
						</section>
					)
				);
			})}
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
