import {
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { EntriesQuery } from "@earendil-works/pi-roam/v1/sessions";
import { cardsPlugin } from "./plugin.ts";

const MAX_ITEMS = 32;
const Label = str({ min: 1, max: 120 });
const Index = int({ min: 0, max: MAX_ITEMS - 1 });
const Amount = int({ min: -1_000_000, max: 1_000_000 });
export const SharedItems = arr(Label, {
	min: 1,
	max: MAX_ITEMS,
});
export const SharedChoice = obj({
	label: Label,
	options: arr(Label, { min: 2, max: MAX_ITEMS }),
});
export type SharedChoice = Static<typeof SharedChoice>;
export const SharedNumber = obj({
	label: Label,
	min: Amount,
	max: Amount,
	step: int({ min: 1, max: 2_000_000 }),
	initial: Amount,
});
export type SharedNumber = Static<typeof SharedNumber>;

export function validSharedNumber(
	{ min, max, step, initial }: SharedNumber,
	value = initial,
) {
	return (
		min < max &&
		(max - min) % step === 0 &&
		value >= min &&
		value <= max &&
		(value - min) % step === 0
	);
}

export const Snapshot = obj({
	revision: int(),
	checked: arr(int()),
	choice: union([int(), nul()]),
	number: union([int(), nul()]),
});
export type Snapshot = Static<typeof Snapshot>;

export const SharedCard = cardsPlugin.remote("shared-card", {
	version: 1,
	params: {
		session: SessionId,
		conversation: ConversationKey,
		entry: int<NonNullable<EntriesQuery["minEntry"]>>({ min: 1 }),
	},
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { snapshot: Snapshot },
	methods: {
		setChecked: method(obj({ index: Index, checked: bool() })),
		setChoice: method(obj({ index: Index })),
		setNumber: method(obj({ value: Amount })),
	},
	ticks: {
		read: { gives: ["snapshot"] },
		send: { gives: ["setChecked", "setChoice", "setNumber"] },
	},
});
