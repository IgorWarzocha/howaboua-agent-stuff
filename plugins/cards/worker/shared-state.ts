import {
	bool,
	type Context,
	forbidden,
	int,
	invalid,
	keyed,
	lit,
	method,
	obj,
	type PiRoamPrincipal,
	type SessionId,
	type Static,
	str,
	union,
	until,
} from "@earendil-works/pi-roam/v1";
import {
	conversationId,
	type ConversationKey,
} from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type chord,
} from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	type CardData,
	cardsPlugin,
	CardShown,
	type RoamFacetHost,
} from "../plugin.ts";
import { SharedCard, Snapshot, validSharedNumber } from "../shared-state.ts";

const Controls = cardsPlugin.document("shared-controls", {
	schema: Snapshot,
	version: 1,
	keyed: true,
	persist: true,
	initial: (): Snapshot => ({
		revision: 0,
		checked: [],
		choice: null,
		number: null,
	}),
	checkpointWhen: () => true,
});

const Edit = union([
	obj({ kind: lit("check"), index: int(), checked: bool() }),
	obj({ kind: lit("choice"), value: int() }),
	obj({ kind: lit("number"), value: int() }),
]);
type Edit = Static<typeof Edit>;

const Store = cardsPlugin.local("shared-controls-store", {
	version: 1,
	params: {},
	members: {
		snapshots: keyed(Snapshot),
		read: method(obj({ key: str() }), Snapshot),
		edit: method(obj({ key: str(), edit: Edit })),
	},
});

function sharedCardKey(
	session: SessionId,
	conversation: ConversationKey,
	entry: number,
) {
	return [session, conversation, entry].join(":");
}

export async function readSharedCard(
	session: SessionId,
	conversation: ConversationKey,
	entry: number,
	ctx: Parameters<Parameters<typeof chord>[0]>[0],
): Promise<Snapshot> {
	const store = await ctx.get(Store, {});
	return store.read({ key: sharedCardKey(session, conversation, entry) }, ctx);
}

function declared(card: CardData, edit: Edit) {
	switch (edit.kind) {
		case "check":
			return card.shared?.[edit.index] !== undefined;
		case "choice":
			return card.sharedChoice?.options[edit.value] !== undefined;
		case "number":
			return (
				card.sharedNumber !== undefined &&
				validSharedNumber(card.sharedNumber, edit.value)
			);
	}
}

function serveStore(host: RoamFacetHost) {
	host.serve(Store, (_params, self) => {
		const snapshots = self.document(Controls);
		return {
			snapshots,
			read: async ({ key }, ctx) => {
				const value = await snapshots.get(key, ctx);
				return value
					? {
							revision: value.revision,
							checked: [...value.checked],
							choice: value.choice,
							number: value.number,
						}
					: { revision: 0, checked: [], choice: null, number: null };
			},
			edit: async ({ key, edit }, ctx) => {
				// Apply just this control to the latest committed value, not the viewer's copy.
				await snapshots.change(
					key,
					(draft) => {
						if (edit.kind === "check") {
							const at = draft.checked.indexOf(edit.index);
							const wasChecked = at >= 0;
							if (edit.checked === wasChecked) return;
							if (edit.checked) draft.checked.push(edit.index);
							else draft.checked.splice(at, 1);
						} else {
							if (draft[edit.kind] === edit.value) return;
							draft[edit.kind] = edit.value;
						}
						draft.revision++;
					},
					ctx,
				);
				return null;
			},
		};
	});
}

export function serveSharedCards(host: RoamFacetHost) {
	serveStore(host);
	host.serve(
		SharedCard,
		({ session, conversation, entry }, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const store = self.get(Store, {});
			const key = sharedCardKey(session, conversation, entry);
			const snapshot = store.snapshots.at(key);
			async function apply(
				edit: Edit,
				ctx: Context & { readonly principal: PiRoamPrincipal | undefined },
			) {
				if (ctx.principal?.kind !== "person")
					throw forbidden("Only people can edit shared card controls.");
				const current = await until(
					harness,
					(value) => value !== undefined,
					ctx,
				);
				const found = await current?.durable.conversation(
					conversationId(conversation),
					ctx,
				);
				const page = await found?.entries(
					{ minEntryId: entry, maxEntryId: entry },
					1,
					undefined,
					ctx,
				);
				const card = page?.items[0];
				if (!card || !CardShown.is(card) || !declared(card.data, edit))
					throw invalid("args", "This card doesn't offer that shared value.");
				return store.edit({ key, edit }, ctx);
			}
			return {
				snapshot: () => snapshot,
				setChecked: ({ index, checked }, ctx) =>
					apply({ kind: "check", index, checked }, ctx),
				setChoice: ({ index }, ctx) =>
					apply({ kind: "choice", value: index }, ctx),
				setNumber: ({ value }, ctx) => apply({ kind: "number", value }, ctx),
			};
		},
		{ admit: admitBySessionAccess(SharedCard) },
	);
}
