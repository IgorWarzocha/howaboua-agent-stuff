import {
	arr,
	bool,
	compile,
	obj,
	opt,
	str,
	type Static,
} from "../reaction-schema.ts";

const reaction = obj({
	id: str({ pattern: "^[a-zA-Z0-9_-]+$" }),
	icon: str(),
	label: str(),
	startTurn: opt(bool()),
	shortcut: opt(str()),
});

export type Reaction<Shortcut extends string = string> = Omit<
	Static<typeof reaction>,
	"shortcut"
> & {
	shortcut?: Shortcut;
};

const reactionConfig = compile(arr(reaction));
export const defaultReactions: readonly Reaction[] = [
	{ id: "like", icon: "👍", label: "OK" },
	{ id: "dislike", icon: "👎", label: "Reconsider" },
	{ id: "push", icon: "⬆️", label: "Push", startTurn: true },
	{ id: "verify", icon: "🔍", label: "Verify", startTurn: true },
];

export function parseReactions<Shortcut extends string>(
	source: string,
	visibleWidth: (icon: string) => number,
	parseShortcut: (shortcut: string, id: string) => Shortcut,
): Reaction<Shortcut>[] {
	const value: unknown = JSON.parse(source);
	if (!reactionConfig.check(value)) {
		throw new Error(
			"Expected reactions with id, icon, label, optional boolean startTurn and optional string shortcut. IDs use letters, digits, underscores or hyphens.",
		);
	}
	const ids = new Set<string>();
	const icons = new Set<string>();
	const shortcuts = new Set<Shortcut>();
	const segmenter = new Intl.Segmenter();
	return value.map(({ shortcut, ...reaction }) => {
		const { id, icon, label } = reaction;
		if (ids.has(id)) throw new Error(`Duplicate reaction ID: ${id}.`);
		if (
			[...segmenter.segment(icon)].length !== 1 ||
			/[\s\p{Cc}\p{Bidi_Control}]/u.test(icon) ||
			![1, 2].includes(visibleWidth(icon))
		) {
			throw new Error(`Reaction "${id}" needs one visible icon.`);
		}
		if (icons.has(icon))
			throw new Error(`Duplicate icon for reaction "${id}".`);
		if (!label.trim() || /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(label)) {
			throw new Error(`Reaction "${id}" needs a non-empty, single-line label.`);
		}
		ids.add(id);
		icons.add(icon);
		if (shortcut === undefined) return reaction;
		const normalized = parseShortcut(shortcut, id);
		if (shortcuts.has(normalized))
			throw new Error(`Duplicate reaction shortcut: ${normalized}.`);
		shortcuts.add(normalized);
		return { ...reaction, shortcut: normalized };
	});
}
