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
import { FeedKind } from "../contract.ts";
import { messages } from "../messages.ts";

const INFO = ["info"] as const;

export function FeedShareNote({ workspace, thing }: SharePartProps) {
	return thing === undefined ? <WorkspaceNote workspace={workspace} /> : null;
}

function WorkspaceNote({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const here = useWorkspace(workspace, INFO);
	const listed = useThings(workspace, { kind: FeedKind });
	if (here.kind !== "ready" || listed.kind !== "ready") return null;
	if (here.held.data.info.kind === SessionWorkspace.name) return null;
	if (!inEffectOf(listed.rows, FeedKind.name)) return null;
	const key =
		here.held.data.info.kind === Pi.name
			? "shareGlobalFeed"
			: "shareProjectFeed";
	return <RowNote data={{ "data-feed-share": "" }}>{t(key)}</RowNote>;
}
