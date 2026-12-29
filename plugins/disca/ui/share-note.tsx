import {
	idOf,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	inEffectOf,
	RowNote,
	useMessages,
	useThing,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import type { SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { DiscaKind } from "../contract.ts";
import { messages } from "../messages.ts";

const READ = ["settings", "home"] as const;

export function DiscaShareNote({ workspace, thing }: SharePartProps) {
	return thing === undefined ? <WorkspaceNote workspace={workspace} /> : null;
}

function WorkspaceNote({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const listed = useThings(workspace, { kind: DiscaKind });
	const row =
		listed.kind === "ready"
			? inEffectOf(listed.rows, DiscaKind.name)
			: undefined;
	const hold = useThing(
		DiscaKind,
		workspace,
		row ? idOf(DiscaKind, row) : undefined,
		READ,
	);
	if (hold.kind !== "ready" || !row) return null;
	const { settings, home } = hold.held.data;
	if (!settings.discord.enabled) return null;
	const isHome = home !== null && home === (workspace as unknown as SessionId);
	const livesHere = row.from === undefined;
	if (!isHome && !livesHere) return null;
	return (
		<RowNote data={{ "data-disca-share": "" }}>{t("shareWarning")}</RowNote>
	);
}
