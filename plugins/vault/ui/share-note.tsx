import { Pi, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	inEffectOf,
	RowNote,
	useMessages,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import type { SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { VaultKind } from "../contract.ts";
import { messages } from "../messages.ts";

const INFO = ["info"] as const;

export function VaultShareNote({ workspace, thing }: SharePartProps) {
	return thing === undefined ? <WorkspaceNote workspace={workspace} /> : null;
}

function WorkspaceNote({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const here = useWorkspace(workspace, INFO);
	const listed = useThings(workspace, { kind: VaultKind });
	if (here.kind !== "ready" || listed.kind !== "ready") return null;
	if (here.held.data.info.kind === SessionWorkspace.name) return null;
	if (!inEffectOf(listed.rows, VaultKind.name)) return null;
	const key =
		here.held.data.info.kind === Pi.name
			? "shareGlobalVault"
			: "shareProjectVault";
	return <RowNote data={{ "data-vault-share": "" }}>{t(key)}</RowNote>;
}
