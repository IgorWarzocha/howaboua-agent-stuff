import {
	ActionRow,
	ErrorLine,
	LogoutIcon,
	RefreshIcon,
	RowList,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import type { McpServerId, McpStatus, McpTransport } from "../contract.ts";
import { messages } from "../messages.ts";
import { type Edit, ServerSignIn } from "./server-sign-in.tsx";
import { nameOf } from "./transport-draft.ts";

export function ConnectionActions({
	edit,
	status,
	thing,
	transport,
}: {
	readonly edit: Edit;
	readonly status: McpStatus;
	readonly thing: McpServerId;
	readonly transport: McpTransport;
}) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	const signedIn = useWatch(edit.signedIn) === true;
	const asks = status.kind === "signIn";
	return (
		<>
			{transport.kind === "http" && (asks || signedIn) ? (
				<ServerSignIn
					edit={edit}
					label={t(asks ? "signInAction" : "signInAgainAction")}
					name={nameOf(transport)}
					onDone={(attempt) =>
						void action.run((ctx) => edit.signIn({ attempt }, ctx))
					}
					thing={thing}
				/>
			) : null}
			<RowList>
				{signedIn ? (
					<ActionRow
						disabled={action.pending}
						Icon={LogoutIcon}
						label={t("signOut")}
						onChoose={() => void action.run((ctx) => edit.signOut({}, ctx))}
					/>
				) : null}
				<ActionRow
					disabled={action.pending}
					Icon={RefreshIcon}
					label={t("reconnect")}
					onChoose={() => void action.run((ctx) => edit.reconnect(ctx))}
				/>
			</RowList>
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
		</>
	);
}
