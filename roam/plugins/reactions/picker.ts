import {
	arr,
	bool,
	nullable,
	obj,
	opt,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { normalizeShortcut, type ReactionView } from "./contract.ts";
import { reactionsPlugin } from "./plugin.ts";

const schema = arr(
	obj({
		catalogue: str(),
		order: arr(str()),
		overrides: arr(
			obj({ id: str(), hidden: bool(), shortcut: opt(nullable(str())) }),
		),
	}),
);
export type PersonalPicker = Static<typeof schema>[number];
export const PickerPreferences = reactionsPlugin.preference<PersonalPicker[]>(
	"picker",
	{
		version: 1,
		schema,
		default: [],
	},
);

type Catalogue = ReactionView["reactions"];
// A reused ID must never turn a personal shortcut into a different instruction.
// Reordering and changes to inherited shortcuts don't change the catalogue.
function catalogueKey(items: Catalogue) {
	return JSON.stringify(
		items
			.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
			.map((item) => [item.id, item.icon, item.label, !!item.startTurn]),
	);
}

export function personalPicker(
	items: Catalogue,
	preferences: PersonalPicker[],
) {
	const catalogue = catalogueKey(items);
	const saved = preferences.find((p) => p.catalogue === catalogue) ?? {
		catalogue,
		order: [],
		overrides: [],
	};
	const positions = new Map(saved.order.map((id, i) => [id, i]));
	const ordered = items.toSorted(
		(a, b) =>
			(positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity),
	);
	const rows = ordered.map((item) => {
		const override = saved.overrides.find((row) => row.id === item.id);
		const key =
			override?.shortcut === undefined ? item.shortcut : override.shortcut;
		return {
			item,
			hidden: override?.hidden ?? false,
			shortcut: override?.shortcut,
			key: key ? normalizeShortcut(key) : undefined,
		};
	});
	// A later shared edit may assign a key already in use. Never dispatch by list order.
	const visible = rows
		.filter((row) => !row.hidden)
		.map(({ item, key, shortcut }) => {
			const rest = { ...item };
			delete rest.shortcut;
			const conflict = rows.some(
				(other) =>
					other.item !== item &&
					other.key === key &&
					(shortcut === undefined || other.shortcut !== undefined),
			);
			return key && !conflict ? { ...rest, shortcut: key } : rest;
		});
	return { saved, rows, visible };
}
