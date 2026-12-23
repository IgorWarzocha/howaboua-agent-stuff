import type { Context } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { type Access, KeyIcon } from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { useMemo } from "react";
import type { McpServerId, McpServerKind } from "../contract.ts";
import { MCP_FLOW, OAUTH } from "../sign-in-methods.ts";

export type Edit = Access<typeof McpServerKind.contract, "edit">;

/** A page without HTTPS can only come back through this machine, whichever way is picked. */
const HTTP_PAGE_METHODS = [OAUTH];

export function SignIn({
	edit,
	label,
	name,
	onDone,
	thing,
}: {
	readonly edit: Edit;
	readonly label: string;
	readonly name: string;
	readonly onDone: (attempt: AttemptId) => void;
	readonly thing: McpServerId;
}) {
	const forThing = useMemo(
		() => ({
			thing,
			start: (method: string, context: Context) =>
				edit.startSignIn({ method }, context),
		}),
		[edit, thing],
	);
	return (
		<SignInForm
			flow={MCP_FLOW}
			forThing={forThing}
			Icon={KeyIcon}
			label={label}
			{...(location.protocol === "https:"
				? {}
				: { methods: HTTP_PAGE_METHODS })}
			name={name}
			onDone={onDone}
			press="row"
		/>
	);
}
