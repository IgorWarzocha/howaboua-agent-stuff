import {
	idOf,
	type SessionId,
	type ThingListRow,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { useThing, useThings, useWatch } from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { DiscaKind } from "../contract.ts";

type Props = {
	workspace: WorkspaceId;
	purpose: "profile" | "share";
	match: (row: ThingListRow) => ReactNode;
	children?: ReactNode;
};

export function ResidentHome(props: Props) {
	const list = useThings(props.workspace, { kind: DiscaKind });
	if (list.kind !== "ready") return props.children;
	// Mirror worker.ts: the nearest readable home wins, even under a blank override.
	return list.rows.reduce<ReactNode>(
		(fallback, row) =>
			row.letIn && !row.hidden && row.kind === DiscaKind.name ? (
				<Candidate {...props} key={row.thing} row={row}>
					{fallback}
				</Candidate>
			) : (
				fallback
			),
		props.children,
	);
}

function Candidate({
	workspace,
	row,
	children,
	match,
	purpose,
}: Props & { row: ThingListRow }) {
	const hold = useThing(DiscaKind, workspace, idOf(DiscaKind, row), ["home"]);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	const settings = useWatch(purpose === "share" ? read?.settings : undefined);
	if (hold.kind !== "ready" || !read) return children;
	const home = hold.held.data.home === (workspace as unknown as SessionId);
	// Sharing the owning project exposes its bot too, not just the bot's own chat.
	if (purpose === "share" && !settings?.discord.enabled) return children;
	return home || (purpose === "share" && row.from === undefined)
		? match(row)
		: children;
}
