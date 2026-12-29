import {
	idOf,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	inEffectOf,
	RowList,
	SmartToyIcon,
	useLinks,
	useMessages,
	useThing,
	useThings,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { DiscaKind } from "../contract.ts";
import { settingsMessages } from "../messages.ts";

export function ProfileLink({
	workspace,
	children,
}: {
	workspace: WorkspaceId;
	children: ReactNode;
}) {
	const { t } = useMessages(settingsMessages);
	const links = useLinks();
	const list = useThings(workspace, { kind: DiscaKind });
	const row =
		list.kind === "ready" ? inEffectOf(list.rows, DiscaKind.name) : undefined;
	const hold = useThing(
		DiscaKind,
		workspace,
		row ? idOf(DiscaKind, row) : undefined,
		["home"],
	);
	if (
		!row ||
		hold.kind !== "ready" ||
		!hold.held.can.read ||
		hold.held.data.home !== (workspace as unknown as SessionId)
	)
		return children;
	return (
		<RowList>
			<ValueRow
				Icon={SmartToyIcon}
				label={t("profile")}
				onChoose={() =>
					links.open(
						{
							kind: "thing",
							workspace: row.from ?? workspace,
							thing: row.thing,
						},
						{ kind: "settings" },
					)
				}
			/>
		</RowList>
	);
}
