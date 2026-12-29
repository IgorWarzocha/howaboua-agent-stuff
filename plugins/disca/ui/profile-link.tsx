import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	RowList,
	SmartToyIcon,
	useLinks,
	useMessages,
	useRolePlaces,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import type { ReactNode } from "react";
import { ResidentHome } from "./home.tsx";
import { settingsMessages } from "../messages.ts";

type ProfileProps = {
	workspace: WorkspaceId;
	sessionName?: string;
	children?: ReactNode;
};
export function ProfileLink({
	workspace,
	sessionName,
	children,
}: ProfileProps) {
	const { t } = useMessages(settingsMessages);
	const links = useLinks();
	return (
		<ResidentHome
			workspace={workspace}
			purpose="profile"
			match={(row) => (
				<RowList>
					<ValueRow
						Icon={SmartToyIcon}
						label={t("profile")}
						value={sessionName ?? ""}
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
			)}
		>
			{children}
		</ResidentHome>
	);
}

export function ProjectProfiles({ workspace }: { workspace: WorkspaceId }) {
	const places = useRolePlaces(workspace, {});
	if (places.kind !== "ready") return null;
	if (
		places.rows.some(
			(row) =>
				row.workspace === workspace && row.kind === SessionWorkspace.name,
		)
	)
		return <ProfileLink workspace={workspace} />;
	return places.rows
		.filter(
			(row) =>
				row.kind === SessionWorkspace.name &&
				row.path.at(-2)?.workspace === workspace,
		)
		.map((row) => (
			<ProfileLink
				key={row.workspace}
				workspace={row.workspace}
				sessionName={row.name}
			/>
		));
}
