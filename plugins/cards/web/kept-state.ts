// What somebody filled in or ticked, kept in this browser so a reload doesn't lose it.
import type { CardState } from "../frame-messages.ts";

// Leave the old, unowned drafts in howaboua.cards untouched, even on eviction.
const KEY = "howaboua.cards.viewer-drafts";
const MAX = 50;

type Kept = Record<string, CardState>;

function all(): Kept {
	try {
		return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Kept;
	} catch {
		return {};
	}
}

export const keptState = (card: string): CardState | undefined => all()[card];

export function keepState(card: string, state: CardState): void {
	const { [card]: _old, ...others } = all();
	const recent = Object.entries(others).slice(1 - MAX);
	try {
		localStorage.setItem(
			KEY,
			JSON.stringify(Object.fromEntries([...recent, [card, state]])),
		);
	} catch {
		// Full or blocked: the card still works until the reload.
	}
}
