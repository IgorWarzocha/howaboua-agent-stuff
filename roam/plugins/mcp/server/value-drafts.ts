// Headers and variables typed in the form of a new server, in memory until it is made or the form is left.
import {
	forbidden,
	type PersonId,
	untilAborted,
} from "@earendil-works/pi-roam/v1";
import type { RoamFacetHost } from "../plugin.ts";
import { admitPeople, McpValueDraft, type SentValues } from "../sent-values.ts";

/** The make comes right after the form lets go. */
const LEFT_MS = 60_000;

const drafts = new Map<string, Record<string, string>>();
const keyOf = (person: PersonId, draft: string) => `${person} ${draft}`;

/** Hands a person's draft over, once. */
export function takeDraft(
	person: PersonId,
	draft: string,
): SentValues | undefined {
	const key = keyOf(person, draft);
	const values = drafts.get(key);
	drafts.delete(key);
	return values;
}

export function serveValueDrafts(host: RoamFacetHost): void {
	host.serve(
		McpValueDraft,
		({ draft }, principal, _admitted, self) => {
			if (principal.kind !== "person") throw forbidden("mcp: only for people");
			const key = keyOf(principal.person, draft);
			const names = self.writable(Object.keys(drafts.get(key) ?? {}));
			const change = (with_: (values: Record<string, string>) => void) => {
				const values = { ...drafts.get(key) };
				with_(values);
				drafts.set(key, values);
				names.set(Object.keys(values));
				return null;
			};
			self.onLive(async (context) => {
				try {
					await untilAborted(context);
				} finally {
					const left = drafts.get(key);
					setTimeout(() => {
						if (drafts.get(key) === left) drafts.delete(key);
					}, LEFT_MS).unref();
				}
			});
			return {
				names: self.derive([names], ([value]) => value),
				put: async ({ name, value }) =>
					change((values) => {
						values[name] = value;
					}),
				remove: async ({ name }) =>
					change((values) => {
						delete values[name];
					}),
			};
		},
		{ admit: admitPeople },
	);
}
