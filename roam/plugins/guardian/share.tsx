import {
	RowNote,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { GuardianKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** Discloses active Guardian rules and approval authority on Share and Invite dialogs. */
export function GuardianShareNote({ workspace, thing }: SharePartProps) {
	return thing !== undefined ? (
		<ThingShareNote thing={thing} workspace={workspace} />
	) : (
		<PlaceShareNote workspace={workspace} />
	);
}

function ThingShareNote({
	thing,
	workspace,
}: Required<Pick<SharePartProps, "workspace" | "thing">>) {
	const { t } = useMessages(messages);
	const list = useThings(workspace, { kind: GuardianKind });
	if (list.kind !== "ready") return null;
	return list.rows.some((row) => row.thing === thing) ? (
		<RowNote>{t("shareGuardianThing")}</RowNote>
	) : null;
}

function PlaceShareNote({ workspace }: Pick<SharePartProps, "workspace">) {
	const { t } = useMessages(messages);
	const list = useThings(workspace, { kind: GuardianKind });
	if (list.kind !== "ready" || list.rows.length === 0) return null;
	return <RowNote>{t("shareGuardianPlace")}</RowNote>;
}
