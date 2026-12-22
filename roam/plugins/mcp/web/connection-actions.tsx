import type { Context } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import {
	type Access,
	ActionRow,
	ErrorLine,
	KeyIcon,
	LogoutIcon,
	RefreshIcon,
	RowList,
	useAction,
	useMessages,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { useMemo } from "react";
import type {
	McpServerId,
	McpServerKind,
	McpStatus,
	McpTransport,
} from "../contract.ts";
import { messages } from "../messages.ts";
import { MCP_FLOW, OAUTH } from "../sign-in-methods.ts";
import { nameOf } from "./transport-draft.ts";

export type Edit = Access<typeof McpServerKind.contract, "edit">;

/** A page without HTTPS can only come back through this machine, whichever way is picked. */
const HTTP_PAGE_METHODS = [OAUTH];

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
	const forThing = useMemo(
		() => ({
			thing,
			start: (method: string, context: Context) =>
				edit.startSignIn({ method }, context),
		}),
		[edit, thing],
	);
	const asks = status.kind === "signIn";
	return (
		<>
			{transport.kind === "http" && (asks || signedIn) ? (
				<SignInForm
					flow={MCP_FLOW}
					forThing={forThing}
					Icon={KeyIcon}
					label={t(asks ? "signInAction" : "signInAgainAction")}
					{...(location.protocol === "https:"
						? {}
						: { methods: HTTP_PAGE_METHODS })}
					name={nameOf(transport)}
					onDone={(attempt: AttemptId) =>
						void action.run((ctx) => edit.signIn({ attempt }, ctx))
					}
					press="row"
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
