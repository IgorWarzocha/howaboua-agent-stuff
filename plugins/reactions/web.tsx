import { IconButton, Stack } from "@earendil-works/elanor-react";
import {
	preferenceSection,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { personalPicker, PickerPreferences } from "./picker.ts";
import { CataloguePreferences } from "./preferences.tsx";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ArrowUpwardIcon,
	ChatBubbleIcon,
	ErrorLine,
	Menu,
	RowNote,
	thingPage,
	useAction,
	useCommandTakes,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	type AnswerFootProps,
	composerPart,
	entryRenderer,
	type SessionPartProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useSyncExternalStore } from "react";
import {
	ImmediateReaction,
	ReactionDelivery,
	ReactionSession,
	ReactionsSettingsKind,
	type ReactionView,
} from "./contract.ts";
import { messages, settingsMessages } from "./messages.ts";
import { reactionsPlugin } from "./plugin.ts";
import styles from "./reactions.module.css";
import { ReactionSettings } from "./settings.tsx";
import { registerAnswerFootItem } from "./shared/roam-answer-foot/actions.tsx";
import { shortcutFromKey } from "./shortcut.tsx";

const webMessages = reactionsPlugin.messages(
	{
		en: {
			picker: "React to this reply",
			change: (label: string) => "Change reaction: " + label,
			remove: (label: string) => "Remove " + label,
			start: (label: string) => label + ", sent right away",
			failed:
				"Could not change the reaction. Wait for Pi to finish and try again.",
			noReply: "No finished reply to react to.",
		},
	},
	"web",
);

export default defineFacet((host, self) => {
	preferenceSection(self, {
		name: "reactions",
		title: messages.message("kindTitle"),
		icon: ChatBubbleIcon,
		component: ReactionPreferences,
	});
	self.contribute(Translations, [
		...messages.translations,
		...webMessages.translations,
		...settingsMessages.translations,
	]);
	thingPage(self, ReactionsSettingsKind, {
		title: messages.message("kindTitle"),
		icon: ChatBubbleIcon,
		views: [],
		configuration: true,
		settings: { component: ReactionSettings },
	});
	// The agent reads the full sentence. People see what they pressed.
	entryRenderer(
		self,
		ImmediateReaction,
		({ entry }) =>
			entry.data.shown ??
			entry.data.content.slice(entry.data.content.lastIndexOf(": ") + 2),
	);
	entryRenderer(self, ReactionDelivery, () => null);
	composerPart(self, {
		slot: "below",
		part: reactionsPlugin.id("replies"),
		component: function Source({ where }) {
			return where.session && where.conversation ? (
				<Replies session={where.session} conversation={where.conversation} />
			) : null;
		},
	});
	registerAnswerFootItem(host, {
		id: reactionsPlugin.id("answer-action"),
		slot: "actions",
		order: 10,
		render: ReplyAction,
	});
});

// AnswerFoot has no conversation ID. Index visible composers by area using
// `answer.key` (`a:<timestamp>`) primary with legacy timestamp fallback,
// never guessing between two replies that collide.
type Reply = ReactionView["replies"][number];
type Matched = { readonly source: Source; readonly reply: Reply };
type Source = {
	session: SessionPartProps["session"];
	catalogue: ReactionView["reactions"];
	area: string | undefined;
	byKey: Map<string, Matched | null>;
	byTime: Map<number, Matched | null>;
	reactions: ReactionView["reactions"];
	toggle: (replyId: string, reaction: string) => void;
	pending: boolean;
};
const sources = new Set<Source>();
const listeners = new Set<() => void>();
let openSources: Source[] = [];
function publish() {
	openSources = [...sources];
	for (const listener of listeners) listener();
}

// Only show catalogues already supplied to an authorized, open composer.
function ReactionPreferences() {
	const { t } = useMessages(settingsMessages);
	const open = useSyncExternalStore(subscribe, () => openSources);
	const catalogues = new Map(
		open.map((source) => [JSON.stringify(source.catalogue), source]),
	);
	return catalogues.size ? (
		<Stack gap="small">
			{[...catalogues].map(([key, source]) => (
				<CataloguePreferences
					key={key}
					session={source.session}
					catalogue={source.catalogue}
				/>
			))}
		</Stack>
	) : (
		<RowNote>{t("noChat")}</RowNote>
	);
}
function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
function lookupByKey(
	area: string | undefined,
	key: string,
): Matched | undefined {
	let found: Matched | undefined;
	for (const source of sources) {
		if (source.area !== area || !source.byKey.has(key)) continue;
		const matched = source.byKey.get(key);
		if (found || !matched) return undefined;
		found = matched;
	}
	return found;
}
function lookupByTime(
	area: string | undefined,
	time: number,
): Matched | undefined {
	if (Number.isNaN(time)) return undefined;
	let found: Matched | undefined;
	for (const source of sources) {
		if (source.area !== area || !source.byTime.has(time)) continue;
		const matched = source.byTime.get(time);
		if (found || !matched) return undefined;
		found = matched;
	}
	return found;
}
function matchFor(
	area: string | undefined,
	key: string,
	time: number,
): { source: Source; reply: Reply } | undefined {
	return lookupByKey(area, key) ?? lookupByTime(area, time);
}

function shortcutOf(event: KeyboardEvent, anchor: HTMLElement | null) {
	if (
		event.defaultPrevented ||
		event.isComposing ||
		event.getModifierState("AltGraph")
	)
		return;
	// Roam places the below slot directly after its composer panel. Fail closed
	// if that relationship is absent: a shortcut must never target another pane.
	if (
		!(event.target instanceof HTMLElement) ||
		!event.target.isContentEditable ||
		!event.target
			.closest("[data-composer]")
			?.nextElementSibling?.contains(anchor)
	)
		return;
	return shortcutFromKey(event);
}

function Replies({ session, conversation }: SessionPartProps) {
	const area = useSessionSide()?.area;
	const { t } = useMessages(webMessages);
	const hold = useHeld(ReactionSession, { session, conversation }, ["view"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const send = held?.can.send;
	const view = held?.data.view;
	const { pending, run, error } = useAction(held);
	const takes = useCommandTakes();
	const anchor = useRef<HTMLSpanElement>(null);
	const [preferences] = usePreference(PickerPreferences);
	useEffect(() => {
		if (!send || !view?.reactions.length) return;
		const byKey = new Map<string, Matched | null>();
		const byTime = new Map<number, Matched | null>();
		function toggle(replyId: string | undefined, reaction: string) {
			if (!send || pending) return;
			void run(async (ctx) => {
				if (replyId === undefined) throw new Error(t("noReply"));
				if (!(await send.toggle({ replyId, reaction }, ctx)))
					throw new Error(t("failed"));
			});
		}
		const source: Source = {
			area,
			byKey,
			byTime,
			session,
			catalogue: view.reactions,
			reactions: personalPicker(view.reactions, preferences).visible,
			toggle,
			pending,
		};
		for (const reply of view.replies) {
			const matched: Matched = { source, reply };
			const key = `a:${reply.timestamp}`;
			byKey.set(key, byKey.has(key) ? null : matched);
			byTime.set(reply.timestamp, byTime.has(reply.timestamp) ? null : matched);
		}
		sources.add(source);
		publish();
		const latest = view.replies.at(-1);
		function onKey(event: KeyboardEvent) {
			const shortcut = shortcutOf(event, anchor.current);
			const item =
				shortcut && source.reactions.find((item) => item.shortcut === shortcut);
			if (!item || takes(event)) return;
			event.preventDefault();
			if (!event.repeat) toggle(latest?.replyId, item.id);
		}
		if (source.reactions.some((item) => item.shortcut))
			window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("keydown", onKey);
			sources.delete(source);
			publish();
		};
	}, [area, send, view, pending, run, session, preferences, takes, t]);
	return (
		<>
			{!!view?.reactions.length && <span hidden ref={anchor} />}
			{error && <ErrorLine text={error} />}
		</>
	);
}

const EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v");

function ReplyAction(props: AnswerFootProps) {
	const area = useSessionSide()?.area;
	const time = props.time ? Date.parse(props.time.dateTime) : NaN;
	const matched = useSyncExternalStore(subscribe, () =>
		matchFor(area, props.answer.key, time),
	);
	// Nothing said, only a reaction. The styles tuck it under the message it answers.
	if (EMOJI.test(props.answer.markdown.trim()))
		return <span className={styles["onlyEmoji"]} hidden />;
	return matched ? (
		<Picker source={matched.source} reply={matched.reply} />
	) : null;
}

function Picker({ source, reply }: { source: Source; reply: Reply }) {
	const { t } = useMessages(webMessages);
	const selected =
		source.reactions.find((item) => item.id === reply.reaction) ??
		source.catalogue.find((item) => item.id === reply.reaction);
	const choices =
		selected && !source.reactions.includes(selected)
			? [...source.reactions, selected]
			: source.reactions;
	if (!choices.length) return null;
	const label = selected ? t("change", selected.label) : t("picker");
	const groups: ReactionView["reactions"][] = [];
	for (const item of choices) {
		const last = groups.at(-1);
		if (last && !!last[0]?.startTurn === !!item.startTurn) last.push(item);
		else groups.push([item]);
	}
	return (
		<Menu.Root orientation="horizontal">
			<Menu.Trigger
				render={
					<IconButton
						aria-label={label}
						title={label}
						hierarchy="tertiary"
						disabled={source.pending}
					/>
				}
			>
				{selected?.icon ?? "🫥"}
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={4}>
					<Menu.Popup aria-label={label} className={styles["picker"]}>
						{groups.map(
							(group, i) =>
								group.length > 0 && (
									<Menu.Group key={i} className={styles["group"]}>
										{group.map((item) => {
											const name =
												item === selected
													? t("remove", item.label)
													: item.startTurn
														? t("start", item.label)
														: item.label;
											return (
												<Menu.Item
													key={item.id}
													aria-label={name}
													title={name}
													className={styles["reaction"]}
													data-selected={item === selected}
													onClick={() => source.toggle(reply.replyId, item.id)}
												>
													<span aria-hidden>{item.icon}</span>
													{item.startTurn && (
														<ArrowUpwardIcon className={styles["sends"]} />
													)}
												</Menu.Item>
											);
										})}
									</Menu.Group>
								),
						)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
