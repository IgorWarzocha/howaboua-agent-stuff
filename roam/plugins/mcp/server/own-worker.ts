import {
	type Admission,
	allow,
	constant,
	deny,
	type PiRoamPrincipal,
	type SessionId,
	type Watchable,
} from "@earendil-works/pi-roam/v1";

type Nothing = Record<string, never>;
const YES: Admission<Nothing> = allow({});
const NO: Admission<never> = deny("mcp: only the session's own worker");

/** Lets in only the worker of the session an object is for. */
export const ownWorker = (
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
): Watchable<Admission<Nothing>> =>
	constant(
		principal.kind === "worker" && principal.session === session ? YES : NO,
	);
