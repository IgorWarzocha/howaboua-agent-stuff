import type { Context, ThingId } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { KeyIcon } from "@earendil-works/pi-roam/v1/web";
import {
	SignInForm,
	type SignInFormProps,
} from "@earendil-works/pi-roam/v1/web/auth";
import { useMemo } from "react";
import { OAUTH, OAUTH_OWN_APP } from "../sign-in-methods.ts";

/** A page without HTTPS can only come back through this machine, whichever way is picked. */
const HTTP_PAGE_METHODS = [OAUTH, OAUTH_OWN_APP];

/** Starts a sign-in through a thing. `start` must stay the same between renders. */
export function SignIn({
	flow,
	label,
	name,
	onDone,
	start,
	target,
	thing,
}: Pick<SignInFormProps, "flow" | "name" | "onDone"> & {
	readonly label: string;
	readonly start: (method: string, context: Context) => Promise<AttemptId>;
	/** Which server of the thing, when it has several. */
	readonly target?: string;
	readonly thing: ThingId;
}) {
	const forThing = useMemo(
		() => ({ thing, start, ...(target === undefined ? {} : { target }) }),
		[start, target, thing],
	);
	return (
		<SignInForm
			flow={flow}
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
