import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ChevronRightIcon,
	ErrorLine,
	HostedView,
	locatedThing,
	NotAvailable,
	type Target,
	useLocate,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { ThingPages } from "@earendil-works/pi-roam/v1/web/kit";
import { useState } from "react";
import type { NoteDetail } from "../contract.ts";
import styles from "./vault.module.css";

export function ContentView({
	note,
	deliberate,
}: {
	readonly note: NoteDetail;
	readonly deliberate: boolean;
}) {
	const [opened, setOpened] = useState<string>();
	if (!note.workspaceId || !note.thingId) return <NotAvailable />;
	const key = note.workspaceId + ":" + note.thingId;
	const label = "Open " + note.noteType;
	if (!deliberate && opened !== key) {
		return (
			<div className={styles["contentPrompt"]}>
				<button
					className={styles["primaryBtn"]}
					type="button"
					title={label}
					onClick={() => setOpened(key)}
				>
					<ChevronRightIcon />
					{label}
				</button>
			</div>
		);
	}
	return (
		<NativeContent
			key={key}
			target={{
				kind: "thing",
				workspace: note.workspaceId as WorkspaceId,
				thing: note.thingId as ThingId,
			}}
		/>
	);
}

function NativeContent({
	target,
}: {
	readonly target: Extract<Target, { kind: "thing" }>;
}) {
	const pages = useRegistry(ThingPages);
	const located = useLocate(target);
	const [piece, setPiece] = useState<readonly string[]>([]);
	if (located.kind === "failed") return <ErrorLine text={located.error} />;
	if (located.kind === "loading" || !pages) return null;
	const row = locatedThing(located);
	const page = row?.letIn && pages.get(row.kind)?.value;
	// Only a kind's own nestable view. An unspecified view can fall back to Settings.
	const view =
		page && !page.configuration && page.views.find((entry) => entry.nests);
	if (!view) return <NotAvailable />;
	return (
		<div className={styles["nativeContent"]}>
			<HostedView
				target={target}
				view={view.id}
				piece={piece}
				onPiece={setPiece}
			/>
		</div>
	);
}
