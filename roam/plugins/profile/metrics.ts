import {
	bool,
	int,
	num,
	obj,
	PersonId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { Language } from "./language.ts";
import type { EntryId } from "@earendil-works/pi-roam/v1/worker";

const count = int({ min: 0 });
const model = { provider: str(), model: str() };
const activity = { first: count, last: count, activeMs: count };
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
	...activity,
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
	...activity,
	person: PersonId,
	...model,
	prompts: count,
	language: Language,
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
const originalCarry = {
	...model,
	previous: position,
	lastError: bool(),
	failedTool: str(),
	failures: count,
};
export const BookmarkV1 = obj({
	through: position,
	context: obj(originalCarry),
});
const Carry = obj({ ...originalCarry, last: count });
export type Carry = Static<typeof Carry>;
export function initialCarry(): Carry {
	return {
		provider: "",
		model: "",
		last: 0,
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
