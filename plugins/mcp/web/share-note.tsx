import {
	idOf,
	type ThingId,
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
import { useCallback, useEffect, useState } from "react";
import { type McpServerId, McpServerKind } from "../contract.ts";
import { type McpFilesId, McpFilesKind } from "../files-kind.ts";
import { messages } from "../messages.ts";

const SERVER_FIELDS = ["signedIn", "values"] as const;
const FILES_FIELDS = ["signedIn"] as const;

/** Warns on Share/Invite ONLY when any in-effect MCP server is signed in or has stored credentials. */
export function McpShareNote({ workspace, thing }: SharePartProps) {
	const servers = useThings(workspace, { kind: McpServerKind });
	const files = useThings(workspace, { kind: McpFilesKind });
	if (servers.kind !== "ready" && files.kind !== "ready") return null;

	if (thing !== undefined) {
		const serverRow =
			servers.kind === "ready"
				? servers.rows.find((row) => row.thing === thing)
				: undefined;
		const serverId = serverRow ? idOf(McpServerKind, serverRow) : undefined;
		if (serverId) {
			return <SingleServerNote server={serverId} workspace={workspace} />;
		}
		const filesRow =
			files.kind === "ready"
				? files.rows.find((row) => row.thing === thing)
				: undefined;
		const filesId = filesRow ? idOf(McpFilesKind, filesRow) : undefined;
		if (filesId) {
			return <SingleFilesNote files={filesId} workspace={workspace} />;
		}
		return null;
	}

	const activeServers =
		servers.kind === "ready"
			? servers.rows.flatMap((row) => {
					if (!row.available || row.hidden) return [];
					const id = idOf(McpServerKind, row);
					return id ? [id] : [];
				})
			: [];
	const activeFilesRow =
		files.kind === "ready"
			? inEffectOf(files.rows, McpFilesKind.name)
			: undefined;
	const activeFiles = activeFilesRow
		? idOf(McpFilesKind, activeFilesRow)
		: undefined;
	if (activeServers.length === 0 && activeFiles === undefined) return null;

	return (
		<PlaceShareNote
			files={activeFiles}
			servers={activeServers}
			workspace={workspace}
		/>
	);
}

function SingleServerNote({
	server,
	workspace,
}: {
	readonly server: McpServerId;
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	const hold = useThing(McpServerKind, workspace, server, SERVER_FIELDS);
	if (hold.kind !== "ready") return null;
	const { signedIn, values } = hold.held.data;
	return signedIn || values.names.length > 0 ? (
		<RowNote>{t("shareWarning")}</RowNote>
	) : null;
}

function SingleFilesNote({
	files,
	workspace,
}: {
	readonly files: McpFilesId;
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	const hold = useThing(McpFilesKind, workspace, files, FILES_FIELDS);
	if (hold.kind !== "ready") return null;
	return hold.held.data.signedIn.length > 0 ? (
		<RowNote>{t("shareWarning")}</RowNote>
	) : null;
}

function PlaceShareNote({
	files,
	servers,
	workspace,
}: {
	readonly files: McpFilesId | undefined;
	readonly servers: readonly McpServerId[];
	readonly workspace: WorkspaceId;
}) {
	const { t } = useMessages(messages);
	const [matching, setMatching] = useState<ReadonlySet<ThingId>>(
		() => new Set(),
	);
	const report = useCallback((id: ThingId, hasCredentials: boolean) => {
		setMatching((current) => {
			const had = current.has(id);
			if (had === hasCredentials) return current;
			const next = new Set(current);
			if (hasCredentials) next.add(id);
			else next.delete(id);
			return next;
		});
	}, []);

	return (
		<>
			{servers.map((server) => (
				<ServerProbe
					key={server}
					onReport={report}
					server={server}
					workspace={workspace}
				/>
			))}
			{files ? (
				<FilesProbe files={files} onReport={report} workspace={workspace} />
			) : null}
			{matching.size > 0 ? <RowNote>{t("shareWarning")}</RowNote> : null}
		</>
	);
}

function ServerProbe({
	onReport,
	server,
	workspace,
}: {
	readonly server: McpServerId;
	readonly workspace: WorkspaceId;
	readonly onReport: (id: ThingId, hasCredentials: boolean) => void;
}) {
	const hold = useThing(McpServerKind, workspace, server, SERVER_FIELDS);
	const hasCredentials =
		hold.kind === "ready" &&
		(hold.held.data.signedIn || hold.held.data.values.names.length > 0);
	useEffect(() => {
		onReport(server, hasCredentials);
		return () => onReport(server, false);
	}, [hasCredentials, onReport, server]);
	return null;
}

function FilesProbe({
	files,
	onReport,
	workspace,
}: {
	readonly files: McpFilesId;
	readonly workspace: WorkspaceId;
	readonly onReport: (id: ThingId, hasCredentials: boolean) => void;
}) {
	const hold = useThing(McpFilesKind, workspace, files, FILES_FIELDS);
	const hasCredentials =
		hold.kind === "ready" && hold.held.data.signedIn.length > 0;
	useEffect(() => {
		onReport(files, hasCredentials);
		return () => onReport(files, false);
	}, [files, hasCredentials, onReport]);
	return null;
}
