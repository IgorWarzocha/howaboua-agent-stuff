import {
	bool,
	int,
	num,
	obj,
	PersonId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import type { EntryId } from "@earendil-works/pi-roam/v1/worker";

const count = int({ min: 0 });
const model = { provider: str(), model: str() };
const day = str({ min: 10, max: 10 });
const tokens = {
	input: count,
	output: count,
	cacheRead: count,
	cacheWrite: count,
};
export const Ledger = obj({ ...tokens, cost: num() });
export type Ledger = Static<typeof Ledger>;
export const ModelDay = obj({
	day,
	...model,
	...tokens,
	reported: num(),
	estimated: num(),
	answers: count,
	tools: count,
	errors: count,
	loops: count,
	compactions: count,
});
export const PersonDay = obj({
	day,
	person: PersonId,
	...model,
	replies: count,
	rage: count,
	repeat: count,
	courtesy: count,
	afterError: count,
	rageAfterError: count,
});
export const ToolCount = obj({ name: str(), calls: count, errors: count });
export type ModelDay = Static<typeof ModelDay>;
export type PersonDay = Static<typeof PersonDay>;
export type ToolCount = Static<typeof ToolCount>;

const position = int<EntryId | 0>({ min: 0 });
const Carry = obj({
	...model,
	previous: position,
	lastError: bool(),
	failedTool: str(),
	failures: count,
});
export type Carry = Static<typeof Carry>;
export function initialCarry(): Carry {
	return {
		provider: "",
		model: "",
		previous: 0,
		lastError: false,
		failedTool: "",
		failures: 0,
	};
}

export const Bookmark = obj({ through: position, context: Carry });
export type Bookmark = Static<typeof Bookmark>;
export type MetricBatch = Bookmark & {
	readonly subagent: boolean;
	readonly complete: boolean;
	readonly models: readonly ModelDay[];
	readonly people: readonly PersonDay[];
	readonly tools: readonly ToolCount[];
	readonly ledger: Ledger | null;
};
