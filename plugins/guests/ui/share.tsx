import {
	RowNote,
	useMessages,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { GuestKind } from "../contract.ts";
import { messages } from "../messages.ts";

/** Warns on Share/Invite when sharing a Guest or a place where Guests live. */
export function GuestShareNote({ workspace, thing }: SharePartProps) {
	const { t } = useMessages(messages);
	const list = useThings(workspace, { kind: GuestKind });
	if (list.kind !== "ready") return null;
	if (thing !== undefined) {
		return list.rows.some((row) => row.thing === thing) ? (
			<RowNote>{t("shareGuest")}</RowNote>
		) : null;
	}
	return list.rows.some((row) => row.available && !row.hidden) ? (
		<RowNote>{t("sharePlaceGuests")}</RowNote>
	) : null;
}
