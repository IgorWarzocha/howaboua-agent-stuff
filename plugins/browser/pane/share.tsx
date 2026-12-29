// Share/Invite disclosures when Browser settings expose a personal or shared agent browser profile.

import { idOf } from "@earendil-works/pi-roam/v1";
import {
	inEffectOf,
	RowNote,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { BrowserSettingsKind } from "../contract.ts";
import { messages } from "../messages.ts";

const SETTINGS_FIELDS = ["enabled", "allowUser"] as const;

export function BrowserShareNote({ workspace, thing }: SharePartProps) {
	const { t } = useMessages(messages);
	const list = useThings(workspace, { kind: BrowserSettingsKind });
	const row =
		list.kind !== "ready"
			? undefined
			: thing !== undefined
				? list.rows.find((candidate) => candidate.thing === thing)
				: inEffectOf(list.rows, BrowserSettingsKind.name);
	const target = row ? idOf(BrowserSettingsKind, row) : undefined;
	const hold = useThing(
		BrowserSettingsKind,
		workspace,
		target,
		SETTINGS_FIELDS,
	);
	if (hold.kind !== "ready" || !hold.held.can.configure) return null;
	if (!hold.held.data.enabled) return null;
	return (
		<RowNote>
			{hold.held.data.allowUser
				? t("shareUserBrowser")
				: t("shareAgentBrowser")}
		</RowNote>
	);
}
