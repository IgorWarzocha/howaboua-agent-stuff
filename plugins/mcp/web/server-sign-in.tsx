import type { Context } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import type { Access } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";
import type { McpServerId, McpServerKind } from "../contract.ts";
import { MCP_FLOW } from "../sign-in-methods.ts";
import { SignIn } from "./sign-in.tsx";

export type Edit = Access<typeof McpServerKind.contract, "edit">;

/** Signs in to a server somebody made. */
export function ServerSignIn({
	edit,
	...rest
}: {
	readonly edit: Edit;
	readonly label: string;
	readonly name: string;
	readonly onDone: (attempt: AttemptId) => void;
	readonly thing: McpServerId;
}) {
	const start = useCallback(
		(method: string, context: Context) => edit.startSignIn({ method }, context),
		[edit],
	);
	return <SignIn {...rest} flow={MCP_FLOW} start={start} />;
}
