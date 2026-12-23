import { Stack } from "@earendil-works/elanor-react";
import { type SessionId, sessionOf } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Access,
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useHeld,
	useLocate,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { type McpFilesId, McpFilesKind } from "../files-kind.ts";
import { messages } from "../messages.ts";
import { McpSessionStatus, type PlaceStatus } from "../session-files.ts";
import { type FilesEdit, FileServerRow } from "./file-server-row.tsx";
import { PATHS, SWITCH_NAMES } from "./files-make.tsx";

export function FilesSettings({
	held,
	readOnly,
	thing,
	workspace,
}: ThingSettingsProps<typeof McpFilesKind>) {
	const { t } = useMessages(messages);
	const located = useLocate({ kind: "thing", workspace, thing });
	const read = held.can.read;
	const machineFile = useWatch(read?.machineFile);
	const projectFile = useWatch(read?.projectFile);
	if (machineFile === undefined || projectFile === undefined) return null;
	const { edit } = held.can;
	const checked = { machineFile, projectFile };
	const inSession =
		located.kind === "ready" &&
		located.path.at(-1)?.kind === SessionWorkspace.name;
	return (
		<Stack align="stretch" gap="xxSmall">
			{SWITCH_NAMES.map((name) => (
				<FileSwitch
					checked={checked[name]}
					edit={readOnly ? undefined : edit}
					key={name}
					name={name}
				/>
			))}
			{inSession ? (
				<>
					<RowHeading>{t("servers")}</RowHeading>
					{/* Signing in changes nothing here, so it also works where the switches come from above. */}
					<SessionServers
						edit={edit}
						session={sessionOf(workspace)}
						thing={thing}
					/>
				</>
			) : null}
		</Stack>
	);
}

function FileSwitch({
	checked,
	edit,
	name,
}: {
	readonly checked: boolean;
	readonly edit: Access<typeof McpFilesKind.contract, "edit"> | undefined;
	readonly name: (typeof SWITCH_NAMES)[number];
}) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	return (
		<>
			<RowList>
				<SwitchRow
					checked={checked}
					description={PATHS[name]}
					disabled={action.pending}
					label={t(name)}
					{...(edit
						? {
								onChange: (on: boolean) =>
									void action.run((ctx) => edit.set({ [name]: on }, ctx)),
							}
						: {})}
				/>
			</RowList>
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
		</>
	);
}

const STATUS = ["status"] as const;

function SessionServers({
	edit,
	session,
	thing,
}: {
	readonly edit: FilesEdit | undefined;
	readonly session: SessionId;
	readonly thing: McpFilesId;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(McpSessionStatus, { session }, STATUS);
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready") return null;
	const { status } = hold.held.data;
	if (status === null) return <RowNote>{t("filesStopped")}</RowNote>;
	if (status.files !== thing) return <RowNote>{t("filesOther")}</RowNote>;
	const shown = status.places.filter(
		({ files, servers }) => servers.length > 0 || files.length > 0,
	);
	if (shown.length === 0) return <RowNote>{t("filesNone")}</RowNote>;
	return shown.map((place) => (
		<PlaceServers
			edit={edit}
			key={`${place.machine} ${place.folder}`}
			place={place}
			session={session}
			thing={thing}
		/>
	));
}

function PlaceServers({
	edit,
	place,
	session,
	thing,
}: {
	readonly thing: McpFilesId;
	readonly edit: FilesEdit | undefined;
	readonly place: PlaceStatus;
	readonly session: SessionId;
}) {
	const { t } = useMessages(messages);
	return (
		<Stack align="stretch" data-mcp-place={place.folder} gap="xxSmall">
			<RowNote>{place.folder}</RowNote>
			<RowList>
				{place.servers.map((server) => (
					<FileServerRow
						edit={edit}
						key={server.name}
						server={server}
						session={session}
						thing={thing}
					/>
				))}
			</RowList>
			{place.files.flatMap(({ off, path, problems }) => [
				...(off ? [<RowNote key={path}>{t("fileOff", path)}</RowNote>] : []),
				...problems.map(({ reason, server }) => (
					<RowNote key={`${path} ${server}`}>
						{t("fileProblem", server ?? path, reason)}
					</RowNote>
				)),
			])}
		</Stack>
	);
}
