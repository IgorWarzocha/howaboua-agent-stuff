import {
	RowNote,
	useHeld,
	useMessages,
	useRolePlaces,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { BotKind, Taggable } from "../contract.ts";
import { messages } from "../messages.ts";
import { placeOf } from "../place.ts";

const BOTS_FIELD = ["bots"] as const;
const NO_FILTER = {};

/** Warns on Share/Invite when access includes a bot session, bot thing, or place containing bots. */
export function BotShareNote({ workspace, thing }: SharePartProps) {
	return thing !== undefined ? (
		<ThingShareNote workspace={workspace} thing={thing} />
	) : (
		<PlaceShareNote workspace={workspace} />
	);
}

function ThingShareNote({
	workspace,
	thing,
}: Required<Pick<SharePartProps, "workspace" | "thing">>) {
	const { t } = useMessages(messages);
	const list = useThings(workspace, { kind: BotKind });
	if (list.kind !== "ready") return null;
	return list.rows.some((row) => row.thing === thing) ? (
		<RowNote>{t("shareBot")}</RowNote>
	) : null;
}

function PlaceShareNote({ workspace }: Pick<SharePartProps, "workspace">) {
	const { t } = useMessages(messages);
	const here = useThings(workspace, { kind: BotKind, from: "here" });
	const places = useRolePlaces(workspace, NO_FILTER);
	const taggable = useHeld(Taggable, {}, BOTS_FIELD);
	if (here.kind === "ready" && here.rows.length > 0)
		return <RowNote>{t("shareBot")}</RowNote>;
	if (places.kind !== "ready" || taggable.kind !== "ready") return null;
	const botWorkspaces = new Set(
		taggable.held.data.bots.map((bot) => placeOf(bot.session)),
	);
	if (!botWorkspaces.size) return null;
	return places.rows.some((row) => botWorkspaces.has(row.workspace)) ? (
		<RowNote>{t("sharePlaceBots")}</RowNote>
	) : null;
}
