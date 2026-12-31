import {
	arr,
	bool,
	editor,
	method,
	nullable,
	num,
	obj,
	opt,
	Session,
	SessionId,
	type Static,
	str,
	viewer,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { reactionsPlugin } from "./plugin.ts";
import { parseReactions } from "./shared/settings.ts";
import { PluginSettings } from "./shared/roam-settings-group/group.ts";

const modifiers = ["ctrl", "shift", "alt", "super"];
const aliases = new Map([
	["esc", "escape"],
	["return", "enter"],
	["arrowup", "up"],
	["arrowdown", "down"],
	["arrowleft", "left"],
	["arrowright", "right"],
]);

export function normalizeShortcut(value: string): string | undefined {
	let key = value.trim().toLowerCase();
	const held = new Set<string>();
	for (;;) {
		const modifier = modifiers.find((name) => key.startsWith(name + "+"));
		if (!modifier) break;
		if (held.has(modifier)) return;
		held.add(modifier);
		key = key.slice(modifier.length + 1);
	}
	key = aliases.get(key) ?? key;
	if (!/^f(?:[1-9]|1[0-2])$/u.test(key)) {
		if (!held.has("ctrl") && !held.has("alt") && !held.has("super")) return;
		if (
			!/^(?:[!-~]|escape|enter|tab|space|up|down|left|right|backspace|delete|home|end|pageup|pagedown|insert)$/u.test(
				key,
			)
		)
			return;
	}
	return [...modifiers.filter((modifier) => held.has(modifier)), key].join("+");
}

export function readReactions(source: string) {
	return parseReactions(
		source,
		(icon) =>
			/[^\p{Default_Ignorable_Code_Point}\p{M}\p{C}]/u.test(icon) ? 1 : 0,
		(shortcut, id) => {
			const normalized = normalizeShortcut(shortcut);
			if (!normalized)
				throw new Error(
					'Reaction "' +
						id +
						'" needs a shortcut with ctrl, alt or super, or a function key (F1–F12).',
				);
			return normalized;
		},
	);
}

export const ReactionsSettingsKind = reactionsPlugin.thing("settings", {
	implements: PluginSettings,
	version: 1,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: { reactions: str() },
	methods: { setReactions: method(obj({ reactions: str() }), str()) },
	ticks: {
		use: {
			label: messages.message("tickUse"),
			for: "agents",
			gives: ["reactions"],
			atLeast: viewer,
		},
		configure: {
			label: messages.message("tickConfigure"),
			for: "people",
			gives: ["reactions", "setReactions"],
			atLeast: editor,
		},
	},
	input: obj({}),
	seed: { name: "Reactions", input: {} },
});

export const ReactionDefinition = obj({
	id: str(),
	icon: str(),
	label: str(),
	shortcut: opt(str()),
	startTurn: opt(bool()),
});

const View = obj({
	reactions: arr(ReactionDefinition),
	replies: arr(
		obj({ replyId: str(), timestamp: num(), reaction: nullable(str()) }),
	),
});
export type ReactionView = Static<typeof View>;

export const ReactionSession = reactionsPlugin.remote("session", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { view: whileFollowed(View) },
	methods: { toggle: method(obj({ replyId: str(), reaction: str() }), bool()) },
	ticks: { send: { gives: ["view", "toggle"] } },
});

export const ImmediateReaction = reactionsPlugin.entry<{
	content: string;
	selectionIds: string[];
	/** What people see: the icon and label. Older entries lack it. */
	shown?: string;
}>("immediate");
export const ReactionDelivery = reactionsPlugin.entry<{
	selectionIds: string[];
}>("delivery");
