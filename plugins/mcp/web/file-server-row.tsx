import { Stack } from "@earendil-works/elanor-react";
import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import {
	type Access,
	ActionRow,
	ErrorLine,
	LogoutIcon,
	PlugConnectIcon,
	RowList,
	RowSheet,
	TextRow,
	useAction,
	useHeld,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useState } from "react";
import type { McpFilesId, McpFilesKind } from "../files-kind.ts";
import { messages } from "../messages.ts";
import { McpFileView, type PlaceStatus } from "../session-files.ts";
import { MCP_FILES_FLOW } from "../sign-in-methods.ts";
import { Problem, StatusText } from "./settings.tsx";
import { SignIn } from "./sign-in.tsx";

export type FilesEdit = Access<typeof McpFilesKind.contract, "edit">;
type Server = PlaceStatus["servers"][number];

const SHOWN = ["status", "tools"] as const;

export function FileServerRow({
	edit,
	server,
	session,
	thing,
}: {
	readonly thing: McpFilesId;
	readonly edit: FilesEdit | undefined;
	readonly server: Server;
	readonly session: SessionId;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const { link, name, url } = server;
	const hold = useHeld(
		McpFileView,
		link === null ? undefined : { session, link },
		SHOWN,
	);
	if (link === null) return <TextRow empty="" text={t("madeInstead", name)} />;
	if (hold.kind !== "ready") return <ValueRow label={name} value="" />;
	const { status, tools } = hold.held.data;
	const line = <StatusText count={tools.length} status={status.kind} />;
	return (
		<>
			<ValueRow control={line} label={name} onChoose={() => setOpen(true)} />
			{open ? (
				<RowSheet
					Icon={PlugConnectIcon}
					line={line}
					onClose={() => setOpen(false)}
					title={name}
				>
					{() => (
						<Stack align="stretch" gap="small">
							<Problem status={status} />
							<RowList>
								<ValueRow
									label={t("tools")}
									value={tools.map((tool) => tool.name).join(", ") || t("none")}
								/>
								{url ? <ValueRow label={t("url")} value={url} /> : null}
							</RowList>
							{edit && url ? (
								<FileSignIn
									asks={status.kind === "signIn"}
									edit={edit}
									link={link}
									server={server}
									thing={thing}
								/>
							) : null}
						</Stack>
					)}
				</RowSheet>
			) : null}
		</>
	);
}

export function FileSignIn({
	asks,
	edit,
	link,
	onSignedIn,
	server,
	thing,
}: {
	readonly thing: McpFilesId;
	readonly asks: boolean;
	readonly edit: FilesEdit;
	readonly link: string;
	readonly onSignedIn?: () => void;
	readonly server: Pick<Server, "key" | "name">;
}) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	const start = useCallback(
		(method: string, context: Context) =>
			edit.startSignIn({ link, method }, context),
		[edit, link],
	);
	const signedIn = useWatch(edit.signedIn)?.includes(server.key) === true;
	if (!asks && !signedIn) return null;
	return (
		<>
			<SignIn
				flow={MCP_FILES_FLOW}
				label={t(asks ? "signInAction" : "signInAgainAction")}
				name={server.name}
				onDone={(attempt) =>
					void action.run(async (ctx) => {
						onSignedIn?.();
						await edit.signIn({ attempt }, ctx);
					})
				}
				start={start}
				target={server.key}
				thing={thing}
			/>
			{signedIn ? (
				<RowList>
					<ActionRow
						disabled={action.pending}
						Icon={LogoutIcon}
						label={t("signOut")}
						onChoose={() =>
							void action.run((ctx) => edit.signOut({ key: server.key }, ctx))
						}
					/>
				</RowList>
			) : null}
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
		</>
	);
}
